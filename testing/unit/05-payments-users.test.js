// Unit test per endpoint API (Supertest) pembayaran, webhook Midtrans, dan manajemen user
const crypto = require('crypto')
const { api, bearer, json } = require('../helpers/api')
const { resetDb, getBooking, userId, q, tokenFor, insertBooking, closeDb } = require('../helpers/db')
const { MIDTRANS_SERVER_KEY, ACCOUNTS } = require('../config')

let tenant, admin
beforeEach(async () => {
  await resetDb()
  ;[tenant, admin] = [bearer(await tokenFor('tenant')), bearer(await tokenFor('admin'))]
})
afterAll(closeDb)

const notif = (order_id, transaction_status, extra = {}) => {
  const body = { order_id, status_code: '200', gross_amount: '500000.00', transaction_status, payment_type: 'bank_transfer', ...extra }
  body.signature_key = extra.signature_key
    ?? crypto.createHash('sha512').update(body.order_id + body.status_code + body.gross_amount + MIDTRANS_SERVER_KEY).digest('hex')
  return body
}

describe('Pembayaran (admin)', () => {
  test('UT-54 ringkasan keuangan menghitung lunas, tertunda, dan belum bayar', async () => {
    await insertBooking({ status: 'accepted', total: 1500000 })
    await insertBooking({ status: 'pending', total: 600000, roomId: 2, receipt: 'http://x/r.jpg' })
    await insertBooking({ status: 'pending', total: 500000, user: 'other' })
    const res = await api.get('/payments/summary').set(admin)
    expect(res.status).toBe(200)
    expect(res.body).toEqual(expect.objectContaining({ total_revenue: 1500000, pending_amount: 600000, pending_count: 1, outstanding_amount: 500000 }))
    expect(res.body.monthly_stats).toEqual([{ month: '2027-01', total: '1500000.00' }])
  })

  test('UT-55 penyewa membuka ringkasan keuangan: 403', async () => {
    await api.get('/payments/summary').set(tenant).expect(403)
  })

  test('UT-56 admin menolak pembayaran: status booking rejected', async () => {
    const id = await insertBooking({ receipt: 'http://x/r.jpg' })
    await api.post(`/payments/${id}/verify`).set(admin).send({ action: 'reject' }).expect(200)
    expect((await getBooking(id)).status).toBe('rejected')
  })

  test('UT-57 aksi verifikasi tidak dikenal: 422', async () => {
    const id = await insertBooking()
    await api.post(`/payments/${id}/verify`).set(admin).send({ action: 'lunas' }).expect(422)
  })

  test('UT-58 ekspor CSV dengan header Authorization: 200 dan berisi data', async () => {
    await insertBooking({ status: 'accepted' })
    const res = await api.get('/payments/export').set(admin).buffer(true)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toMatch(/text\/csv/)
    expect(res.text).toContain('ID Booking')
    expect(res.text).toContain(ACCOUNTS.tenant.name)
  })
})

describe('POST /payments/notification (webhook Midtrans)', () => {
  test('UT-59 signature palsu: 403 dan status booking tidak berubah', async () => {
    const id = await insertBooking({ orderId: 'SIKOS-1-100' })
    await api.post('/payments/notification').set(json).send(notif('SIKOS-1-100', 'settlement', { signature_key: 'palsu' })).expect(403)
    expect((await getBooking(id)).status).toBe('pending')
  })

  test('UT-60 settlement dengan signature valid: booking accepted', async () => {
    const id = await insertBooking({ orderId: 'SIKOS-1-100' })
    await api.post('/payments/notification').set(json).send(notif('SIKOS-1-100', 'settlement')).expect(200)
    expect((await getBooking(id)).status).toBe('accepted')
  })

  test('UT-61 order_id tidak dikenal: 404', async () => {
    const res = await api.post('/payments/notification').set(json).send(notif('SIKOS-999-1', 'settlement'))
    expect(res.status).toBe(404)
  })
})

describe('Manajemen user (admin)', () => {
  test('UT-62 daftar user hanya berisi penyewa dan tidak memuat password', async () => {
    const res = await api.get('/users').set(admin)
    expect(res.status).toBe(200)
    expect(res.body.map((u) => u.email).sort()).toEqual([ACCOUNTS.tenant.email, ACCOUNTS.other.email].sort())
    for (const u of res.body) expect(u).not.toHaveProperty('password')
  })

  test('UT-63 kode OTP user tidak boleh ikut terkirim di respons /users', async () => {
    await q("update users set verification_otp='123456' where email=$1", [ACCOUNTS.tenant.email])
    const res = await api.get('/users').set(admin)
    const budi = res.body.find((u) => u.email === ACCOUNTS.tenant.email)
    expect(budi).not.toHaveProperty('verification_otp')
  })

  test('UT-64 admin menghapus akunnya sendiri: 400', async () => {
    await api.delete(`/users/${await userId('admin')}`).set(admin).expect(400)
  })
})
