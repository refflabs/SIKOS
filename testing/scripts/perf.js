// Menjalankan JMeter (mode CLI) dan membuat HTML Dashboard.
// Pemakaian: node scripts/perf.js load   |   node scripts/perf.js stress   |   node scripts/perf.js seed
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { resetDb, q, tokenFor, closeDb } = require('../helpers/db')

const jenis = process.argv[2]
const dir = path.join(__dirname, '..')
const isWin = process.platform === 'win32'

async function seed() {
  await resetDb()
  // Stok dibuat sangat besar supaya yang terukur latensi server, bukan stok habis
  await q("update rooms set capacity=100000, stock=100000, status='available' where id=1")
  const tokens = []
  for (let i = 0; i < 10; i++) tokens.push(await tokenFor(i % 2 ? 'other' : 'tenant'))
  fs.mkdirSync(path.join(dir, 'performance', 'data'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'performance', 'data', 'tokens.csv'), tokens.join('\n') + '\n')
  await closeDb()
  console.log('Data uji performa siap: stok Kamar Kosongan 100.000, 10 token penyewa.')
}

function cariJMeter() {
  const nama = isWin ? 'jmeter.bat' : 'jmeter'
  const lokal = [process.env.JMETER_HOME, path.join(os.homedir(), 'apache-jmeter-5.6.3')].filter(Boolean).map((h) => path.join(h, 'bin', nama))
  return lokal.find((f) => fs.existsSync(f)) || nama
}

(async () => {
  if (!['load', 'stress', 'seed'].includes(jenis)) { console.error('Pilih: load, stress, atau seed'); process.exit(1) }
  await seed()
  if (jenis === 'seed') return
  const jtl = path.join('reports', `perf-${jenis}.jtl`)
  const html = path.join('reports', `perf-${jenis}`)
  fs.rmSync(path.join(dir, jtl), { force: true })
  fs.rmSync(path.join(dir, html), { recursive: true, force: true })
  fs.mkdirSync(path.join(dir, 'reports'), { recursive: true })
  const args = ['-n', '-t', path.join('performance', `sikos-${jenis}-test.jmx`), '-l', jtl, '-j', path.join('reports', 'jmeter.log'), '-e', '-o', html,
    '-Jjmeter.reportgenerator.overall_granularity=1000',
    '-Jjmeter.reportgenerator.apdex_satisfied_threshold=500', '-Jjmeter.reportgenerator.apdex_tolerated_threshold=2000']
  const jm = cariJMeter()
  const r = spawnSync(isWin ? `"${jm}"` : jm, args, { cwd: dir, stdio: 'inherit', shell: isWin })
  if (r.status !== 0) { console.error('JMeter gagal dijalankan. Cek "jmeter -v" atau isi variabel JMETER_HOME.'); process.exit(1) }
  const st = JSON.parse(fs.readFileSync(path.join(dir, html, 'statistics.json'), 'utf8'))
  console.table(Object.values(st).map((s) => ({
    Label: s.transaction, Sampel: s.sampleCount, 'Error %': +s.errorPct.toFixed(2), 'Rata2 ms': +s.meanResTime.toFixed(1), 'Maks ms': s.maxResTime,
    'p90 ms': +s.pct1ResTime.toFixed(0), 'p95 ms': +s.pct2ResTime.toFixed(0), 'p99 ms': +s.pct3ResTime.toFixed(0), 'Throughput/s': +s.throughput.toFixed(2),
  })))
  console.log(`Dashboard: testing/${html.replace(/\\/g, '/')}/index.html`)
})()
