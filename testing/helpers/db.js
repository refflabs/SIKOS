// Akses langsung ke database test: reset data seed dan verifikasi state.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { Pool } = require('pg')
const cfg = require('../config')

const pool = new Pool({ ...cfg.DB, max: 4, idleTimeoutMillis: 500, allowExitOnIdle: true })
pool.on('error', () => {}) // koneksi idle terputus saat environment dimatikan
const q = async (sql, params = []) => (await pool.query(sql, params)).rows
const one = async (sql, params = []) => (await q(sql, params))[0]

// Hash bcrypt (cost 12) untuk password akun uji di config.js
const HASH = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'password-hash.json'), 'utf8'))

const ROOMS = [
  { name: 'Kamar Kosongan', type: 'kosongan', price: 500000, image: 'kosongan.jpg', facilities: [], capacity: 10, stock: 10, description: 'Kamar kosongan tanpa fasilitas tambahan. Listrik sudah termasuk, kamar mandi luar.' },
  { name: 'Kamar Isian', type: 'fasilitas', price: 600000, image: 'fasilitas.jpg', facilities: ['Kasur', 'Lemari', 'Kipas'], capacity: 13, stock: 13, description: 'Kamar dengan fasilitas kasur, lemari, dan kipas angin. Listrik sudah termasuk, kamar mandi luar.' },
  { name: 'Kamar Penuh', type: 'fasilitas', price: 650000, image: 'fasilitas.jpg', facilities: ['Kasur'], capacity: 0, stock: 0, description: 'Kamar uji dengan stok habis.' },
]

function removeUploadedReceipts(urls) {
  for (const u of urls) {
    const m = String(u || '').match(/\/uploads\/(receipt_[\w.]+)$/)
    if (m) fs.rmSync(path.join(cfg.BACKEND, 'public', 'uploads', m[1]), { force: true })
  }
}

// Mengembalikan database ke kondisi awal yang selalu sama (idempotent).
async function resetDb() {
  if (cfg.DB.host !== '127.0.0.1' || cfg.DB.database !== 'sikos_test') throw new Error('resetDb hanya boleh dijalankan pada database test lokal')
  removeUploadedReceipts((await q('select payment_receipt from bookings where payment_receipt is not null')).map((r) => r.payment_receipt))
  await q('truncate users, rooms, bookings, personal_access_tokens, cache restart identity cascade')
  for (const [key, a] of Object.entries(cfg.ACCOUNTS)) {
    await q(
      `insert into users (name,email,email_verified_at,password,role,phone,created_at,updated_at) values ($1,$2,now(),$3,$4,$5,now(),now())`,
      [a.name, a.email, HASH[key], key === 'admin' ? 'admin' : 'user', key === 'admin' ? '081200000001' : '081200000002'],
    )
  }
  for (const r of ROOMS) {
    await q(
      `insert into rooms (name,type,price,capacity,stock,status,description,image,facilities,size,created_at,updated_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'3x4 m',now(),now())`,
      [r.name, r.type, r.price, r.capacity, r.stock, r.stock > 0 ? 'available' : 'booked', r.description, `${cfg.API_ORIGIN}/images/${r.image}`, JSON.stringify(r.facilities)],
    )
  }
}

const userId = async (key) => Number((await one('select id from users where email=$1', [cfg.ACCOUNTS[key].email])).id)
const getRoom = (id) => one('select * from rooms where id=$1', [id])
const getBooking = (id) => one('select * from bookings where id=$1', [id])
const getOtp = async (email) => (await one('select verification_otp from users where email=$1', [email]))?.verification_otp

// Token Sanctum dibuat langsung di database supaya tes yang tidak menguji login
// tidak perlu melewati OTP setiap kali.
async function tokenFor(key) {
  const plain = crypto.randomBytes(20).toString('hex')
  const hash = crypto.createHash('sha256').update(plain).digest('hex')
  const row = await one(
    `insert into personal_access_tokens (tokenable_type,tokenable_id,name,token,abilities,created_at,updated_at)
     values ('App\\Models\\User',$1,'test',$2,'["*"]',now(),now()) returning id`,
    [await userId(key), hash],
  )
  return `${row.id}|${plain}`
}

async function insertBooking({ user = 'tenant', roomId = 1, status = 'pending', months = 1, occupants = 1, checkIn = '2027-01-10', total = 500000, receipt = null, orderId = null, notes = null } = {}) {
  const row = await one(
    `insert into bookings (user_id,room_id,check_in,check_out,duration_months,occupant_count,total_price,status,payment_receipt,midtrans_order_id,notes,created_at,updated_at)
     values ($1,$2,$3::date,($3::date + ($4 || ' month')::interval)::date,$4::int,$5,$6,$7,$8,$9,$10,now(),now()) returning id`,
    [await userId(user), roomId, checkIn, months, occupants, total, status, receipt, orderId, notes],
  )
  if (['pending', 'accepted'].includes(status)) await q('update rooms set stock = greatest(stock - 1, 0) where id=$1', [roomId])
  return Number(row.id)
}

const closeDb = () => pool.end()

module.exports = { q, one, resetDb, userId, getRoom, getBooking, getOtp, tokenFor, insertBooking, closeDb }
