// Unit test per endpoint API (Supertest) kamar: /rooms
const { api, bearer, json } = require('../helpers/api')
const { resetDb, getRoom, tokenFor, closeDb } = require('../helpers/db')

beforeEach(resetDb)
afterAll(closeDb)

describe('GET /rooms', () => {
  test('UT-29 daftar kamar bisa dilihat tanpa login: 200', async () => {
    const res = await api.get('/rooms').set(json)
    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(3)
    expect(res.body[0]).toEqual(expect.objectContaining({ id: 1, name: 'Kamar Kosongan', price: '500000.00', stock: 10 }))
  })

  test('UT-30 filter type, status, dan max_price bekerja bersamaan', async () => {
    const res = await api.get('/rooms').query({ type: 'fasilitas', status: 'available', max_price: 600000 }).set(json)
    expect(res.status).toBe(200)
    expect(res.body.map((r) => r.name)).toEqual(['Kamar Isian'])
  })

  test('UT-31 detail kamar yang ada: 200', async () => {
    const res = await api.get('/rooms/2').set(json)
    expect(res.status).toBe(200)
    expect(res.body.facilities).toEqual(['Kasur', 'Lemari', 'Kipas'])
  })

  test('UT-32 detail kamar yang tidak ada: 404', async () => {
    await api.get('/rooms/9999').set(json).expect(404)
  })

  test('UT-33 ID kamar bukan angka (/rooms/abc): 404, bukan error server', async () => {
    const res = await api.get('/rooms/abc').set(json)
    expect(res.status).toBe(404)
  })
})

describe('Kelola kamar (admin)', () => {
  const baru = { name: 'Kamar VIP', type: 'fasilitas', price: 900000, capacity: 4, facilities: ['AC'] }

  test('UT-34 admin menambah kamar: 201, stok mengikuti kapasitas', async () => {
    const res = await api.post('/rooms').set(bearer(await tokenFor('admin'))).send(baru)
    expect(res.status).toBe(201)
    expect((await getRoom(res.body.room.id)).stock).toBe(4)
  })

  test('UT-35 penyewa menambah kamar: 403', async () => {
    await api.post('/rooms').set(bearer(await tokenFor('tenant'))).send(baru).expect(403)
  })

  test('UT-36 harga negatif: 422', async () => {
    const res = await api.post('/rooms').set(bearer(await tokenFor('admin'))).send({ ...baru, price: -1 })
    expect(res.status).toBe(422)
    expect(res.body.errors).toHaveProperty('price')
  })

  test('UT-37 admin mengubah harga kamar: 200 dan tersimpan', async () => {
    await api.put('/rooms/1').set(bearer(await tokenFor('admin'))).send({ price: 550000 }).expect(200)
    expect(Number((await getRoom(1)).price)).toBe(550000)
  })

  test('UT-38 admin menghapus kamar: 200, lalu 404 saat dibuka', async () => {
    await api.delete('/rooms/3').set(bearer(await tokenFor('admin'))).expect(200)
    await api.get('/rooms/3').set(json).expect(404)
  })
})
