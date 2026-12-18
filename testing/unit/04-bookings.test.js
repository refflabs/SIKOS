// Unit test per endpoint API (Supertest) pemesanan: /bookings
const { api, bearer, json } = require('../helpers/api')
const { resetDb, getRoom, getBooking, tokenFor, insertBooking, closeDb } = require('../helpers/db')

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
let tenant, other, admin

beforeEach(async () => {
  await resetDb()
  ;[tenant, other, admin] = [bearer(await tokenFor('tenant')), bearer(await tokenFor('other')), bearer(await tokenFor('admin'))]
})
afterAll(closeDb)

describe('POST /bookings', () => {
  test('UT-39 tanpa login: 401', async () => {
    await api.post('/bookings').set(json).send({ room_id: 1, check_in: '2027-01-10', duration_months: 1 }).expect(401)
  })

  test('UT-40 booking 3 bulan 1 penghuni: 201, total 1.500.000, check-out benar', async () => {
    const res = await api.post('/bookings').set(tenant).send({ room_id: 1, check_in: '2027-01-10', duration_months: 3 })
    expect(res.status).toBe(201)
    expect(res.body.booking.status).toBe('pending')
    expect(Number(res.body.booking.total_price)).toBe(1500000)
    expect(res.body.booking.check_out.slice(0, 10)).toBe('2027-04-10')
  })

  test('UT-41 booking 2 penghuni: ada tambahan 100.000 per bulan', async () => {
    const res = await api.post('/bookings').set(tenant).send({ room_id: 2, check_in: '2027-01-10', duration_months: 3, occupant_count: 2 })
    expect(res.status).toBe(201)
    expect(Number(res.body.booking.total_price)).toBe(2100000)
  })

  test('UT-42 stok kamar habis: 422', async () => {
    const res = await api.post('/bookings').set(tenant).send({ room_id: 3, check_in: '2027-01-10', duration_months: 1 })
    expect(res.status).toBe(422)
    expect(res.body.message).toMatch(/habis/i)
  })

  test.each([
    ['durasi 0 bulan', { duration_months: 0 }, 'duration_months'],
    ['penghuni 3 orang', { occupant_count: 3 }, 'occupant_count'],
    ['kamar tidak ada', { room_id: 9999 }, 'room_id'],
  ])('UT-43 input tidak valid (%s): 422', async (_k, patch, field) => {
    const res = await api.post('/bookings').set(tenant).send({ room_id: 1, check_in: '2027-01-10', duration_months: 1, ...patch })
    expect(res.status).toBe(422)
    expect(res.body.errors).toHaveProperty(field)
  })

  test('UT-44 tanggal masuk di masa lalu: 422', async () => {
    const res = await api.post('/bookings').set(tenant).send({ room_id: 1, check_in: '2020-01-01', duration_months: 1 })
    expect(res.status).toBe(422)
  })
})

describe('Akses dan perubahan booking', () => {
  test('UT-45 penyewa hanya melihat booking miliknya', async () => {
    const milikBudi = await insertBooking({ user: 'tenant' })
    await insertBooking({ user: 'other' })
    const res = await api.get('/bookings').set(tenant)
    expect(res.status).toBe(200)
    expect(res.body.map((b) => b.id)).toEqual([milikBudi])
  })

  test('UT-46 membuka detail booking orang lain: 403', async () => {
    const id = await insertBooking({ user: 'tenant' })
    await api.get(`/bookings/${id}`).set(other).expect(403)
  })

  test('UT-47 penyewa membatalkan booking pending: 200, stok kembali', async () => {
    const id = await insertBooking({ user: 'tenant' })
    expect((await getRoom(1)).stock).toBe(9)
    await api.put(`/bookings/${id}`).set(tenant).send({ status: 'rejected', notes: 'cancelled_by_user' }).expect(200)
    expect((await getBooking(id)).status).toBe('rejected')
    expect((await getRoom(1)).stock).toBe(10)
  })

  test('UT-48 penyewa menyetujui booking sendiri (status accepted): 422', async () => {
    const id = await insertBooking({ user: 'tenant' })
    await api.put(`/bookings/${id}`).set(tenant).send({ status: 'accepted' }).expect(422)
    expect((await getBooking(id)).status).toBe('pending')
  })

  test('UT-49 perpanjangan saat booking masih pending: 422', async () => {
    const id = await insertBooking({ user: 'tenant' })
    await api.post(`/bookings/${id}/renew`).set(tenant).send({ duration_months: 1 }).expect(422)
  })

  test('UT-50 admin menyetujui perpanjangan 2 bulan: durasi, check-out, total bertambah', async () => {
    const id = await insertBooking({ user: 'tenant', status: 'accepted' })
    await api.post(`/bookings/${id}/renew`).set(tenant).send({ duration_months: 2 }).expect(200)
    await api.put(`/bookings/${id}`).set(admin).send({ renewal_action: 'approve' }).expect(200)
    const b = (await api.get(`/bookings/${id}`).set(admin)).body
    expect(b.duration_months).toBe(3)
    expect(b.check_out.slice(0, 10)).toBe('2027-04-10')
    expect(Number(b.total_price)).toBe(1500000)
    expect(b.renewal_requested).toBe(false)
  })
})

describe('POST /bookings/{id}/payment-receipt', () => {
  test('UT-51 pemilik mengunggah bukti bayar PNG: 200 dan tersimpan', async () => {
    const id = await insertBooking({ user: 'tenant' })
    await api.post(`/bookings/${id}/payment-receipt`).set(tenant).send({ image: PNG }).expect(200)
    expect((await getBooking(id)).payment_receipt).toMatch(/\/uploads\/receipt_.+\.png$/)
  })

  test('UT-52 format gambar tidak didukung (svg/bmp): 422', async () => {
    const id = await insertBooking({ user: 'tenant' })
    await api.post(`/bookings/${id}/payment-receipt`).set(tenant).send({ image: PNG.replace('image/png', 'image/bmp') }).expect(422)
  })

  test('UT-53 mengunggah bukti bayar ke booking orang lain: 403', async () => {
    const id = await insertBooking({ user: 'tenant' })
    const res = await api.post(`/bookings/${id}/payment-receipt`).set(other).send({ image: PNG })
    expect(res.status).toBe(403)
    expect((await getBooking(id)).payment_receipt).toBeNull()
  })
})
