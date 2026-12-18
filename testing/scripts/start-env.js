// Menyalakan seluruh komponen SIKOS untuk pengujian:
//   PostgreSQL (lokal, terisolasi) -> migrasi -> API Laravel -> realtime server -> frontend
// Jalankan: npm run server      Berhenti: Ctrl + C
const { spawn, spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const net = require('net')
const cfg = require('../config')
const { resetDb } = require('../helpers/db')
const startBalancer = require('./load-balancer')

const isWin = process.platform === 'win32'
const children = []
let pg

const log = (m) => console.log(`[env] ${m}`)
const fail = (m) => { console.error(`\n[env] GAGAL: ${m}\n`); shutdown(1) }

function findPhp() {
  const candidates = [process.env.PHP_BIN, 'php']
  if (isWin) {
    for (const base of ['D:\\laragon\\bin\\php', 'C:\\laragon\\bin\\php']) {
      if (fs.existsSync(base)) for (const d of fs.readdirSync(base)) candidates.push(path.join(base, d, 'php.exe'))
    }
    candidates.push('C:\\xampp\\php\\php.exe')
  }
  for (const c of candidates.filter(Boolean)) {
    const r = spawnSync(c, ['-r', 'echo PHP_VERSION_ID;'], { encoding: 'utf8' })
    const id = Number((r.stdout || '').match(/\d{5,}/)?.[0])
    if (id >= 80300) return c
  }
  return null
}

// Ekstensi yang belum aktif di php.ini dinyalakan lewat argumen, tanpa mengubah php.ini.
function phpExtArgs(php) {
  const loaded = spawnSync(php, ['-m'], { encoding: 'utf8' }).stdout.toLowerCase().split(/\r?\n/)
  const need = ['openssl', 'mbstring', 'curl', 'fileinfo', 'pdo_pgsql']
  const missing = need.filter((e) => !loaded.includes(e))
  if (!missing.length) return []
  log(`Mengaktifkan ekstensi PHP sementara: ${missing.join(', ')}`)
  const extDir = path.join(path.dirname(php), 'ext')
  const args = isWin && fs.existsSync(extDir) ? ['-d', `extension_dir=${extDir}`] : []
  for (const e of missing) args.push('-d', `extension=${e}`)
  return args
}

// OPcache seperti di server produksi: kode PHP tidak dikompilasi ulang di setiap request.
function opcacheArgs(php, i) {
  const loaded = /Zend OPcache/i.test(spawnSync(php, ['-m'], { encoding: 'utf8' }).stdout)
  const args = ['-d', 'opcache.enable=1', '-d', `opcache.cache_id=sikos${i}`]
  if (loaded) return args
  const extDir = path.join(path.dirname(php), 'ext')
  if (isWin && fs.existsSync(path.join(extDir, 'php_opcache.dll'))) return ['-d', `zend_extension=${path.join(extDir, 'php_opcache.dll')}`, ...args]
  return []
}

function waitPort(port, name, ms = 60000) {
  const t0 = Date.now()
  return new Promise((resolve, reject) => {
    const tick = () => {
      const s = net.connect(port, '127.0.0.1')
      s.once('connect', () => { s.destroy(); resolve() })
      s.once('error', () => {
        s.destroy()
        if (Date.now() - t0 > ms) reject(new Error(`${name} tidak merespons di port ${port}`))
        else setTimeout(tick, 250)
      })
    }
    tick()
  })
}

function portInUse(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1')
    s.once('connect', () => { s.destroy(); resolve(true) })
    s.once('error', () => { s.destroy(); resolve(false) })
  })
}

function run(name, cmd, args, opts) {
  const out = fs.openSync(path.join(cfg.TMP, `${name}.log`), 'w')
  const p = spawn(cmd, args, { stdio: ['ignore', out, out], ...opts })
  p.on('exit', (code) => { if (!stopping) fail(`${name} berhenti (kode ${code}). Lihat testing/.tmp/${name}.log`) })
  children.push(p)
  return p
}

let stopping = false
async function shutdown(code = 0) {
  if (stopping) return
  stopping = true
  for (const c of children) { try { c.kill() } catch {} }
  if (pg) { try { await pg.stop() } catch {} }
  process.exit(code)
}
process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

async function main() {
  fs.mkdirSync(cfg.TMP, { recursive: true })

  for (const [n, p] of [...Object.entries(cfg.PORT), ...cfg.API_WORKERS.map((w) => ['proses PHP', w])]) {
    if (await portInUse(p)) return fail(`Port ${p} (${n}) sudah dipakai. Tutup "npm run server" yang lama dulu.`)
  }
  if (!fs.existsSync(path.join(cfg.BACKEND, 'vendor', 'autoload.php'))) return fail('Folder Backend/vendor belum ada. Jalankan "composer install" di folder Backend.')
  if (!fs.existsSync(path.join(cfg.FRONT, 'node_modules'))) return fail('Front/Front/node_modules belum ada. Jalankan "npm install" di Front/Front.')
  if (!fs.existsSync(path.join(cfg.REALTIME, 'node_modules', 'express'))) return fail('Dependensi realtime-server belum ada. Jalankan "npm install" di realtime-server.')

  const php = findPhp()
  if (!php) return fail('PHP 8.3 ke atas tidak ditemukan. Isi variabel PHP_BIN dengan lokasi php.exe.')
  const ext = phpExtArgs(php)

  // 1. PostgreSQL lokal (engine sama dengan Supabase)
  const { default: EmbeddedPostgres } = await import('embedded-postgres')
  const dataDir = path.join(cfg.TMP, 'pgdata')
  pg = new EmbeddedPostgres({
    databaseDir: dataDir, user: cfg.DB.user, password: cfg.DB.password, port: cfg.DB.port,
    persistent: true, createPostgresUser: !isWin, onLog: () => {}, onError: () => {},
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  })
  if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) { log('Inisialisasi PostgreSQL...'); await pg.initialise() }
  await pg.start()
  try { await pg.createDatabase(cfg.DB.database) } catch {}
  log(`PostgreSQL siap di 127.0.0.1:${cfg.DB.port}`)

  // 2. Variabel environment khusus testing. Nilai ini menang atas Backend/.env,
  //    jadi .env yang mengarah ke Supabase tidak ikut terpakai.
  const env = {
    ...process.env,
    APP_NAME: 'SIKOS-TEST', APP_ENV: 'local', APP_DEBUG: 'true', APP_URL: cfg.API_ORIGIN,
    APP_KEY: 'base64:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=', BCRYPT_ROUNDS: '12',
    DB_CONNECTION: 'pgsql', DB_URL: '', DB_HOST: cfg.DB.host, DB_PORT: String(cfg.DB.port),
    DB_DATABASE: cfg.DB.database, DB_USERNAME: cfg.DB.user, DB_PASSWORD: cfg.DB.password, DB_SSLMODE: 'disable',
    CACHE_STORE: 'database', SESSION_DRIVER: 'array', QUEUE_CONNECTION: 'sync', MAIL_MAILER: 'log',
    LOG_CHANNEL: 'single', LOG_LEVEL: 'warning',
    REALTIME_SERVER_URL: cfg.SOCKET, REALTIME_SOCKET_SECRET: cfg.SOCKET_SECRET, FRONTEND_URL: cfg.WEB,
    MIDTRANS_SERVER_KEY: cfg.MIDTRANS_SERVER_KEY, MIDTRANS_IS_PRODUCTION: 'false',
    HUGGINGFACE_TOKEN: 'token-palsu-untuk-testing',
  }
  for (const d of ['storage/framework/sessions', 'storage/framework/views', 'storage/framework/cache/data', 'storage/logs', 'bootstrap/cache']) {
    fs.mkdirSync(path.join(cfg.BACKEND, d), { recursive: true })
  }
  // Konfigurasi yang di-cache akan mengabaikan variabel di atas, jadi ditolak.
  if (fs.existsSync(path.join(cfg.BACKEND, 'bootstrap/cache/config.php'))) return fail('Config Laravel sedang di-cache. Jalankan "php artisan config:clear" di Backend.')

  const artisan = (...a) => spawnSync(php, [...ext, 'artisan', ...a], { cwd: cfg.BACKEND, env, encoding: 'utf8' })
  const check = artisan('tinker', '--execute', 'echo config("database.default")."|".config("database.connections.pgsql.host")."|".config("database.connections.pgsql.database");')
  if (!(check.stdout || '').includes(`pgsql|${cfg.DB.host}|${cfg.DB.database}`)) {
    return fail(`Laravel tidak memakai database test lokal, jadi dibatalkan.\n${check.stdout}${check.stderr}`)
  }
  log('Migrasi database test...')
  const mig = artisan('migrate:fresh', '--force')
  if (mig.status !== 0) return fail(`Migrasi gagal:\n${mig.stdout}${mig.stderr}`)
  await resetDb()

  // 3. API Laravel: 4 proses PHP di belakang satu alamat
  const router = path.join(cfg.BACKEND, 'vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php')
  cfg.API_WORKERS.forEach((port, i) => {
    const opcache = opcacheArgs(php, i)
    run(`api-${i + 1}`, php, [...ext, ...opcache, '-d', 'upload_max_filesize=12M', '-d', 'post_max_size=16M', '-S', `127.0.0.1:${port}`, router], {
      cwd: path.join(cfg.BACKEND, 'public'), env: { ...env, PHP_CLI_SERVER_WORKERS: '' },
    })
  })
  for (const port of cfg.API_WORKERS) await waitPort(port, 'API Laravel')
  await startBalancer(cfg.PORT.api, cfg.API_WORKERS)
  log(`API Laravel siap di ${cfg.API}`)

  // 4. Realtime server (Socket.IO)
  const rtDir = path.join(cfg.TMP, 'realtime')
  fs.rmSync(rtDir, { recursive: true, force: true })
  fs.mkdirSync(rtDir, { recursive: true })
  run('realtime', process.execPath, [path.join(cfg.REALTIME, 'index.js')], {
    cwd: rtDir,
    env: { ...process.env, PORT: String(cfg.PORT.socket), SOCKET_SECRET: cfg.SOCKET_SECRET, LARAVEL_API_URL: cfg.API, CORS_ORIGIN: `${cfg.WEB}`, NODE_ENV: 'development' },
  })
  await waitPort(cfg.PORT.socket, 'Realtime server')
  log(`Realtime server siap di ${cfg.SOCKET}`)

  // 5. Frontend React (Vite)
  run('web', process.execPath, [path.join(cfg.FRONT, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(cfg.PORT.web), '--strictPort'], {
    cwd: cfg.FRONT,
    env: { ...process.env, VITE_API_URL: cfg.API, VITE_SOCKET_URL: cfg.SOCKET, VITE_APP_URL: cfg.WEB },
  })
  await waitPort(cfg.PORT.web, 'Frontend')
  log(`Frontend siap di ${cfg.WEB}`)
  console.log('\n=== Environment pengujian SIKOS siap. Biarkan terminal ini terbuka. ===\n')
}

main().catch((e) => fail(e.stack || e.message))
