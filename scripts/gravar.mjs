// Robô que grava as filas da Disney e da Universal (Orlando).
// Roda a cada 15 minutos pelo GitHub Actions (.github/workflows/gravar-filas.yml) e salva em data/:
//   latest.json     → fotografia mais recente, com brinquedos, shows e personagens (o site usa se a busca ao vivo falhar)
//   raw/AAAA-MM-DD.csv → todas as leituras do dia (hora de Orlando), base para posts de "melhor horário"
//   atracoes.json   → nome e parque de cada atração (o CSV guarda só o id)
//   stats.json      → média de espera por atração, por meia hora, separando dia útil (u) e fim de semana (f)
//   horarios/AAAA-MM-DD.json → horário do dia de cada parque: entrada antecipada (Early Entry / Early Park Admission),
//                      abertura e fechamento oficiais (buscado uma vez por dia no ThemeParks.wiki)
//   manha/AAAA-MM-DD.csv → só as leituras da entrada antecipada (fase "antecipada") e da 1ª hora após a abertura
//                      oficial (fase "abertura"), já marcadas, para a análise separar esse período
// Nessas janelas o robô lê a cada ~5 min (fora delas, a cada ~13 min): ver proximaEspera().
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
async function buscar(id, rota = 'live') {
  if (MOCK) return JSON.parse(await readFile(`${MOCK}/${id}${rota === 'live' ? '' : '.' + rota}.json`, 'utf8'));
  for (let t = 1; t <= 3; t++) {
    try {
      const r = await fetch(API + id + '/' + rota, { headers: { 'user-agent': 'filas-parques (GitHub Actions)' } });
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

// ---------- Horários do dia e janelas da manhã ----------
const MIN = 60000;
const ANTES = 15 * MIN;       // começa a ler rápido 15 min antes da entrada antecipada
const PRIMEIRA_HORA = 60 * MIN; // e segue rápido até 1 h depois da abertura oficial
const RAPIDO = 300, NORMAL = 780; // segundos de espera entre rodadas (o ThemeParks.wiki atualiza a cada ~5 min)

// Disney: "Early Entry" vem como TICKETED_EVENT; Universal: "Early Park Admission" vem como EXTRA_HOURS.
// Só conta o que termina na abertura oficial (descarta horário estendido da noite e festas pagas).
function horarioDoDia(sched) {
  const doDia = (sched.schedule || []).filter(x => x.date === o.data);
  const oper = doDia.filter(x => x.type === 'OPERATING').sort((a, b) => a.openingTime.localeCompare(b.openingTime))[0];
  if (!oper) return null;
  const abre = new Date(oper.openingTime);
  const cedo = doDia.filter(x => (x.type === 'EXTRA_HOURS' || x.type === 'TICKETED_EVENT')
      && !/party|after|evening|noite|celebration/i.test(x.description || '')
      && new Date(x.openingTime) < abre && Math.abs(new Date(x.closingTime) - abre) <= 30 * MIN)
    .sort((a, b) => a.openingTime.localeCompare(b.openingTime))[0];
  return { nome: sched.name, antecipada: cedo ? cedo.openingTime : null, tipo: cedo ? (cedo.description || cedo.type) : null,
    abertura: oper.openingTime, fechamento: oper.closingTime };
}
async function lerHorarios() {
  const arq = `${PASTA}/horarios/${o.data}.json`;
  const h = await lerJson(arq, { data: o.data, buscado: null, parques: {} });
  // Parque sem horário (resposta falhou ou veio sem o dia de hoje) fica de fora e é buscado de novo, no máximo a cada 20 min
  const faltam = [...PARQUES].filter(id => !h.parques[id]);
  if (!faltam.length || (h.buscado && agora - new Date(h.buscado) < 20 * MIN)) return h;
  const res = await Promise.allSettled(faltam.map(id => buscar(id, 'schedule')));
  res.forEach((r, i) => {
    const hd = r.status === 'fulfilled' ? horarioDoDia(r.value) : null;
    if (hd) h.parques[faltam[i]] = hd; else console.warn('Horário não veio:', faltam[i]);
  });
  h.buscado = agora.toISOString();
  await mkdir(`${PASTA}/horarios`, { recursive: true });
  await writeFile(arq, JSON.stringify(h, null, 1));
  return h;
}
let horarios = { parques: {} };
try { horarios = await lerHorarios(); } catch (e) { console.warn('Sem horários hoje:', e.message); }

// Fase de um parque agora: "antecipada" (antes da abertura oficial: entrada antecipada, ou atração que a fonte
// já mostra funcionando até 1 h antes dela), "abertura" (1ª hora após abrir) ou null
function fase(parque) {
  const h = horarios.parques[parque];
  if (!h) return null;
  const abre = new Date(h.abertura);
  if (agora < abre && agora >= new Date(h.antecipada || h.abertura) - 60 * MIN) return 'antecipada';
  if (agora >= abre && agora - abre < PRIMEIRA_HORA) return 'abertura';
  return null;
}
// Quantos segundos esperar até a próxima rodada: rápido nas janelas da manhã; e, se uma janela começa
// antes da próxima rodada normal, acorda na hora em que ela começa.
function proximaEspera() {
  let seg = NORMAL;
  for (const h of Object.values(horarios.parques)) {
    if (!h) continue;
    const ini = new Date(h.antecipada || h.abertura) - ANTES, fim = +new Date(h.abertura) + PRIMEIRA_HORA;
    if (agora >= ini && agora < fim) return RAPIDO;
    if (ini > agora) seg = Math.min(seg, Math.max(60, Math.round((ini - agora) / 1000)));
  }
  return seg;
}
const esperaSeg = proximaEspera();
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `espera=${esperaSeg}\n`);
console.log(`Próxima rodada em ${esperaSeg} s.`);

const resultados = await Promise.allSettled(DESTINOS.map(id => buscar(id)));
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

// Leituras da manhã, marcadas por fase
const manha = comFila.map(i => [i, fase(i.parque)]).filter(([, f]) => f);
if (manha.length) {
  await mkdir(`${PASTA}/manha`, { recursive: true });
  const arqM = `${PASTA}/manha/${o.data}.csv`;
  if (!existsSync(arqM)) await writeFile(arqM, 'hora,fase,atracao_id,espera\n');
  await appendFile(arqM, manha.map(([i, f]) => `${o.hhmm},${f},${i.id},${i.espera}`).join('\n') + '\n');
}

const atracoes = await lerJson(`${PASTA}/atracoes.json`, {});
for (const i of itens) atracoes[i.id] = { nome: i.nome, parque: i.parque };
await writeFile(`${PASTA}/atracoes.json`, JSON.stringify(atracoes, null, 1));

const st = await lerJson(`${PASTA}/stats.json`, { atualizado: null, datas: [], rides: {} });
const tipo = o.fds ? 'f' : 'u';
// As médias contam no máximo 1 leitura a cada ~10 min, como antes das janelas rápidas:
// assim uma manhã com leituras a cada 5 min não pesa mais que as outras.
const contaMedia = !st.media_em || agora - new Date(st.media_em) >= 10 * MIN;
if (contaMedia) st.media_em = agora.toISOString();
for (const i of contaMedia ? comFila : []) {
  const c = ((st.rides[i.id] ??= {})[tipo] ??= {})[o.slot] ??= [0, 0];
  c[0] += 1; c[1] += i.espera;
}
if (!st.datas.includes(o.data)) st.datas.push(o.data);
st.atualizado = agora.toISOString();
await writeFile(`${PASTA}/stats.json`, JSON.stringify(st));

console.log(`${o.data} ${o.hhmm} (Orlando): ${comFila.length} atrações com fila gravadas de ${itens.length} lidas` + (manha.length ? ` (${manha.length} na janela da manhã).` : '.'));
