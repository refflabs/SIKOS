// SIT: integrasi Booking <-> Kamar <-> Pembayaran <-> Database <-> Realtime server
const crypto = require('crypto')
const { test, expect } = require('@playwright/test')
const { resetDb, q, tokenFor, getRoom, getBooking, insertBooking } = require('../helpers/db')
const { connectSocket } = require('../helpers/browser')
const { API, MIDTRANS_SERVER_KEY } = require('../config')

test.beforeEach(resetDb)
const auth = (t) => ({ Authorization: `Bearer ${t}`, Accept: 'application/json' })
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

test('SIT-04 booking baru: tersimpan di DB, stok berkurang, event terkirim ke admin dan publik', async ({ request }) => {
  const publik = await connectSocket(null)
  const admin = await connectSocket(await tokenFor('admin'))
  await admin.ask('client:subscribe', { channels: ['admin'] })

  const res = await request.post(`${API}/bookings`, { headers: auth(await tokenFor('tenant')), data: { room_id: 1, check_in: '2027-01-10', duration_months: 1 } })
  expect(res.status()).toBe(201)
  const { booking } = await res.json()

  expect((await getBooking(booking.id)).status).toBe('pending')
  expect((await getRoom(1)).stock).toBe(9)
  await admin.waitEvent('booking:created', (e) => e.payload.id === booking.id && e.payload.user_name === 'Budi Penyewa')
  await publik.waitEvent('room:updated', (e) => e.payload.id === 1 && e.payload.stock === 9)
  expect(publik.events.map((e) => e.name)).not.toContain('booking:created')
  publik.close(); admin.close()
})

test('SIT-05 kamar terakhir dipesan: status kamar jadi booked dan penyewa berikutnya ditolak', async ({ request }) => {
  const admin = auth(await tokenFor('admin'))
  const kamar = (await (await request.post(`${API}/rooms`, { headers: admin, data: { name: 'Kamar Tunggal', type: 'kosongan', price: 500000, capacity: 1 } })).json()).room
  const pesan = async (u) => request.post(`${API}/bookings`, { headers: auth(await tokenFor(u)), data: { room_id: kamar.id, check_in: '2027-01-10', duration_months: 1 } })
  expect((await pesan('tenant')).status()).toBe(201)
  expect(await getRoom(kamar.id)).toEqual(expect.objectContaining({ stock: 0, status: 'booked' }))
  expect((await pesan('other')).status()).toBe(422)
})

test('SIT-06 dua penyewa memesan kamar terakhir secara bersamaan: hanya satu yang boleh berhasil', async ({ request }) => {
  const [budi, citra] = [auth(await tokenFor('tenant')), auth(await tokenFor('other'))]
  const pesan = (headers) => request.post(`${API}/bookings`, { headers, data: { room_id: 1, check_in: '2027-01-10', duration_months: 1 } })
  const gagal = []
  for (let putaran = 1; putaran <= 15; putaran++) {
    await q('truncate bookings')
    await q("update rooms set capacity=1, stock=1, status='available' where id=1")
    const status = (await Promise.all([pesan(budi), pesan(citra)])).map((r) => r.status())
    const sukses = status.filter((x) => x === 201).length
    if (sukses !== 1) gagal.push(`putaran ${putaran}: ${sukses} booking, stok ${(await getRoom(1)).stock}`)
  }
  expect(gagal).toEqual([])
})

test('SIT-07 unggah bukti bayar, file bisa dibuka, admin menyetujui, penyewa melihat status accepted', async ({ request }) => {
  const penyewa = auth(await tokenFor('tenant'))
  const id = await insertBooking({ user: 'tenant' })
  expect((await request.post(`${API}/bookings/${id}/payment-receipt`, { headers: penyewa, data: { image: PNG } })).status()).toBe(200)
  const file = await request.get((await getBooking(id)).payment_receipt)
  expect(file.status()).toBe(200)
  expect(file.headers()['content-type']).toContain('image/png')

  const sum = async () => (await request.get(`${API}/payments/summary`, { headers: auth(await tokenFor('admin')) })).json()
  expect(await sum()).toEqual(expect.objectContaining({ pending_count: 1, total_revenue: 0 }))
  expect((await request.post(`${API}/payments/${id}/verify`, { headers: auth(await tokenFor('admin')), data: { action: 'accept' } })).status()).toBe(200)
  expect(await sum()).toEqual(expect.objectContaining({ pending_count: 0, total_revenue: 500000 }))

  const milik = await (await request.get(`${API}/bookings`, { headers: penyewa })).json()
  expect(milik[0]).toEqual(expect.objectContaining({ id, status: 'accepted' }))
})

test('SIT-08 webhook Midtrans "expire": booking rejected, stok kembali, event terkirim ke admin', async ({ request }) => {
  const id = await insertBooking({ orderId: 'SIKOS-1-100' })
  expect((await getRoom(1)).stock).toBe(9)
  const admin = await connectSocket(await tokenFor('admin'))
  await admin.ask('client:subscribe', { channels: ['admin'] })
  const b = { order_id: 'SIKOS-1-100', status_code: '202', gross_amount: '500000.00', transaction_status: 'expire', payment_type: 'qris' }
  b.signature_key = crypto.createHash('sha512').update(b.order_id + b.status_code + b.gross_amount + MIDTRANS_SERVER_KEY).digest('hex')
  expect((await request.post(`${API}/payments/notification`, { data: b })).status()).toBe(200)
  expect(await getBooking(id)).toEqual(expect.objectContaining({ status: 'rejected', notes: 'expire' }))
  expect((await getRoom(1)).stock).toBe(10)
  await admin.waitEvent('booking:status_changed', (e) => e.payload.id === id && e.payload.status === 'rejected')
  admin.close()
})

test('SIT-09 sewa yang lewat 3 hari dari check-out dilepas otomatis saat daftar kamar dibuka', async ({ request }) => {
  const lewat = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10)
  const id = await insertBooking({ status: 'accepted', checkIn: lewat, months: 1 })
  expect((await getRoom(1)).stock).toBe(9)
  expect((await request.get(`${API}/rooms`)).status()).toBe(200)
  expect((await getBooking(id)).status).toBe('ended')
  expect((await getRoom(1)).stock).toBe(10)
})
