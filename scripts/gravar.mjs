// Robô que grava as filas da Disney e da Universal (Orlando).
// Roda a cada 15 minutos pelo GitHub Actions (.github/workflows/gravar-filas.yml) e salva em data/:
//   latest.json     → fotografia mais recente, com brinquedos, shows e personagens (o site usa se a busca ao vivo falhar)
//   raw/AAAA-MM-DD.csv → todas as leituras do dia (hora de Orlando), base para posts de "melhor horário"
//   atracoes.json   → nome e parque de cada atração (o CSV guarda só o id)
//   stats.json      → média de espera por atração, por meia hora, separando dia útil (u) e fim de semana (f)
import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const API = 'https://api.themeparks.wiki/v1/entity/';
const DESTINOS = ['e957da41-3552-4cf6-b636-5babc5cbc4e5', '89db5d43-c434-4097-b71f-f6869f495a22']; // Walt Disney World, Universal Orlando
const PARQUES = new Set([
  '75ea578a-adc8-4116-a54d-dccb60765ef9', // Magic Kingdom
  '47f90d2c-e191-4239-a466-5892ef59a88b', // EPCOT
  '288747d1-8b4f-4a64-867e-ea7c9b27bad8', // Hollywood Studios
  '1c84a229-8862-4648-9c71-378ddd2c7693', // Animal Kingdom
  'eb3f4560-2383-4a36-9152-6b3e5ed6bc57', // Universal Studios Florida
  '267615cc-8943-4c2a-ae2c-5da728ca591f', // Islands of Adventure
  '12dbb85b-265f-44e6-bccf-f1faa17211fc'  // Epic Universe
]);
const PASTA = process.env.FILAS_PASTA || 'data';
const MOCK = process.env.FILAS_MOCK_DIR; // só para teste: lê JSONs locais em vez da internet

const espera = ms => new Promise(r => setTimeout(r, ms));
async function buscar(id) {
  if (MOCK) return JSON.parse(await readFile(`${MOCK}/${id}.json`, 'utf8'));
  for (let t = 1; t <= 3; t++) {
    try {
      const r = await fetch(API + id + '/live', { headers: { 'user-agent': 'filas-parques (GitHub Actions)' } });
      if (r.ok) return await r.json();
      console.warn(`Tentativa ${t}: HTTP ${r.status}`);
    } catch (e) { console.warn(`Tentativa ${t}: ${e.message}`); }
    await espera(5000 * t);
  }
  throw new Error('Falha ao buscar ' + id);
}

function orlando(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(d).map(x => [x.type, x.value]));
  const h = +p.hour % 24, m = +p.minute;
  return { data: `${p.year}-${p.month}-${p.day}`, hhmm: `${String(h).padStart(2, '0')}:${p.minute}`, slot: h * 2 + (m >= 30 ? 1 : 0), fds: p.weekday === 'Sat' || p.weekday === 'Sun' };
}
const lerJson = async (arq, padrao) => { try { return JSON.parse(await readFile(arq, 'utf8')); } catch { return padrao; } };

const agora = process.env.FILAS_AGORA ? new Date(process.env.FILAS_AGORA) : new Date();
const o = orlando(agora);

const resultados = await Promise.allSettled(DESTINOS.map(buscar));
const ok = resultados.filter(r => r.status === 'fulfilled').map(r => r.value);
if (!ok.length) { console.error('Nenhum destino respondeu.'); process.exit(1); }

// Mesmo formato que o site usa (função enxugar do index.html): brinquedos, shows e personagens
const ehPersonagem = n => /\b(meet|character|santa)\b/i.test(n);
function enxugar(x) {
  const q = x.queue || {};
  const base = { id: x.id, nome: x.name, parque: x.parkId, status: x.status, espera: q.STANDBY?.waitTime ?? null, single: q.SINGLE_RIDER?.waitTime ?? null, at: x.lastUpdated };
  if (x.entityType !== 'SHOW') return { ...base, tipo: 'atracao' };
  const st = (x.showtimes || []).filter(s => s.startTime && orlando(new Date(s.startTime)).data === o.data);
  const ponto = s => !s.endTime || s.endTime === s.startTime;
  return { ...base, tipo: ehPersonagem(x.name) ? 'personagem' : 'show',
    sessoes: st.filter(s => s.type === 'Performance Time' || (s.type === 'Special Ticketed Event' && ponto(s))).map(s => s.startTime).sort(),
    faixas: st.filter(s => (s.type === 'Operating' || s.type === 'Special Ticketed Event') && !ponto(s)).map(s => [s.startTime, s.endTime]),
    evento: st.length > 0 && st.every(s => s.type === 'Special Ticketed Event') };
}
const itens = ok.flatMap(r => r.liveData || [])
  .filter(x => (x.entityType === 'ATTRACTION' || x.entityType === 'SHOW') && PARQUES.has(x.parkId))
  .map(enxugar)
  .sort((a, b) => a.parque.localeCompare(b.parque) || a.nome.localeCompare(b.nome));
const comFila = itens.filter(i => i.status === 'OPERATING' && typeof i.espera === 'number');

if (!comFila.length) { console.log(`${o.data} ${o.hhmm} (Orlando): parques fechados, nada a gravar.`); process.exit(0); }

await mkdir(`${PASTA}/raw`, { recursive: true });
await writeFile(`${PASTA}/latest.json`, JSON.stringify({ atualizado: agora.toISOString(), itens }));

const csv = `${PASTA}/raw/${o.data}.csv`;
if (!existsSync(csv)) await writeFile(csv, 'hora,atracao_id,espera\n');
await appendFile(csv, comFila.map(i => `${o.hhmm},${i.id},${i.espera}`).join('\n') + '\n');

const atracoes = await lerJson(`${PASTA}/atracoes.json`, {});
for (const i of itens) atracoes[i.id] = { nome: i.nome, parque: i.parque };
await writeFile(`${PASTA}/atracoes.json`, JSON.stringify(atracoes, null, 1));

const st = await lerJson(`${PASTA}/stats.json`, { atualizado: null, datas: [], rides: {} });
const tipo = o.fds ? 'f' : 'u';
for (const i of comFila) {
  const c = ((st.rides[i.id] ??= {})[tipo] ??= {})[o.slot] ??= [0, 0];
  c[0] += 1; c[1] += i.espera;
}
if (!st.datas.includes(o.data)) st.datas.push(o.data);
st.atualizado = agora.toISOString();
await writeFile(`${PASTA}/stats.json`, JSON.stringify(st));

console.log(`${o.data} ${o.hhmm} (Orlando): ${comFila.length} atrações com fila gravadas de ${itens.length} lidas.`);
