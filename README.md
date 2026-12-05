# Filas ao vivo · Orlando

Ferramenta que lê as filas da Disney e da Universal (Orlando) e diz **o que vale a pena fazer agora**.

**Abrir o site:** https://igorzsanches-ux.github.io/filas-parques/

## O que tem aqui

- **Site (`index.html`)**: abre no celular pelo GitHub Pages. Você escolhe os parques do dia (pode ser mais de um), marca as favoritas com ★ ou deixa o site sugerir os destaques. A quantidade de destaques muda conforme o número de parques do dia (1 parque = lista completa; 4 parques = só os imperdíveis). O cartão "Vá agora" ordena pelo que está com fila boa naquele momento. Se o dia tiver mais de um parque, atrações de outro parque contam ~45 min de deslocamento. Toque em ✓ quando fizer a atração. A lista zera sozinha no dia seguinte.
- **Robô (`.github/workflows/gravar-filas.yml` + `scripts/gravar.mjs`)**: a cada 15 minutos ele grava as filas em `data/`. Com alguns dias de histórico, o site passa a mostrar "X min abaixo do normal deste horário" e o "melhor horário" de cada atração.
  - `data/raw/AAAA-MM-DD.csv`: todas as leituras do dia, em hora de Orlando. Serve de base para posts de "melhor horário".
  - `data/stats.json`: média por atração a cada meia hora, separando dia útil e fim de semana.
  - `data/latest.json`: a leitura mais recente. O site usa esse arquivo se a busca ao vivo falhar.
  - `data/horarios/AAAA-MM-DD.json`: horário do dia de cada parque (entrada antecipada, abertura e fechamento oficiais), lido uma vez por dia no ThemeParks.wiki. Disney chama de *Early Entry*; Universal, de *Early Park Admission*.
  - `data/manha/AAAA-MM-DD.csv`: só as leituras da **entrada antecipada** (fase `antecipada`) e da **1ª hora depois da abertura oficial** (fase `abertura`), já marcadas, para a análise separar esse período. `antecipada` = antes da abertura oficial (inclui atração que a fonte já mostra funcionando até 1 h antes da entrada antecipada). O `raw` continua com tudo, no mesmo formato.
  - Na análise, cada dia pesa igual: primeiro a média do dia em cada faixa, depois a média entre os dias. O `stats.json` conta no máximo 1 leitura a cada ~10 min, para as manhãs rápidas não pesarem mais.
- **Janelas da manhã:** de 15 min antes da entrada antecipada até 1 h depois da abertura oficial, o robô lê a cada ~5 min (fora disso, a cada ~13 min). Se o horário de um parque não vier, o robô segue no ritmo normal e tenta buscar de novo a cada 20 min.

## Custo

Zero, desde que o repositório seja **público**. Nesse caso o GitHub Pages e o GitHub Actions são gratuitos. O repositório não guarda nada pessoal: as favoritas ficam só no navegador do celular.

## Avisos

- O agendador do GitHub não disparou neste repositório, então o robô funciona em corrente: cada rodada grava, espera ~13 minutos e chama a próxima. O agendamento fica como reserva. Para parar: **Actions → Gravar filas → "..." → Disable workflow**. Para religar, habilite de novo e clique em **Run workflow**.
- Os dados de fila são do [ThemeParks.wiki](https://themeparks.wiki).
