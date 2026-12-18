// Konfigurasi terpusat environment pengujian SIKOS.
// Port sengaja dibedakan dari port development (8000/5173/6001) supaya tes
// tidak pernah menyentuh server yang terhubung ke Supabase produksi.
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const PORT = { db: 54329, api: 8010, socket: 6011, web: 5180 }
const API_WORKERS = [8021, 8022, 8023, 8024] // 4 proses PHP di belakang port api

module.exports = {
  ROOT,
  BACKEND: path.join(ROOT, 'Backend'),
  FRONT: path.join(ROOT, 'Front', 'Front'),
  REALTIME: path.join(ROOT, 'realtime-server'),
  TMP: path.join(__dirname, '.tmp'),
  PORT,
  API_WORKERS,
  DB: { host: '127.0.0.1', port: PORT.db, user: 'sikos_test', password: 'sikos_test', database: 'sikos_test' },
  API_ORIGIN: `http://127.0.0.1:${PORT.api}`,
  API: `http://127.0.0.1:${PORT.api}/api`,
  SOCKET: `http://127.0.0.1:${PORT.socket}`,
  WEB: `http://127.0.0.1:${PORT.web}`,
  SOCKET_SECRET: 'rahasia-khusus-testing',
  MIDTRANS_SERVER_KEY: 'SB-Mid-server-KHUSUS-TESTING',
  // Akun data uji. Hanya ada di database test lokal.
  ACCOUNTS: {
    admin: { name: 'Admin Uji', email: 'admin@sikos.test', password: 'AdminUji@2026' },
    tenant: { name: 'Budi Penyewa', email: 'budi@sikos.test', password: 'Penyewa@2026' },
    other: { name: 'Citra Penyewa', email: 'citra@sikos.test', password: 'Penyewa@2026' },
  },
}
