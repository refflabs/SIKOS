// Unit test per endpoint API (Supertest) autentikasi: /register, /verify, /login, /me, /logout, /forgot-password, /reset-password
const { api, bearer, json } = require('../helpers/api')
const { resetDb, one, q, getOtp, tokenFor, closeDb } = require('../helpers/db')
const { ACCOUNTS } = require('../config')

const valid = {
  name: 'Dewi Penyewa', email: 'dewi@sikos.test', phone: '081234567890',
  password: 'Rahasia@123', password_confirmation: 'Rahasia@123',
}

beforeEach(resetDb)
afterAll(closeDb)

describe('POST /register', () => {
  test('UT-14 data valid: 201, akun tersimpan dan belum terverifikasi', async () => {
    const res = await api.post('/register').set(json).send(valid)
    expect(res.status).toBe(201)
    expect(res.body.email).toBe(valid.email)
    const u = await one('select * from users where email=$1', [valid.email])
    expect(u.email_verified_at).toBeNull()
    expect(u.role).toBe('user')
    expect(u.password).not.toBe(valid.password)
    expect(u.verification_otp).toMatch(/^\d{6}$/)
  })

  test('UT-15 email sudah terdaftar: 422', async () => {
    const res = await api.post('/register').set(json).send({ ...valid, email: ACCOUNTS.tenant.email })
    expect(res.status).toBe(422)
    expect(res.body.errors).toHaveProperty('email')
  })

  test('UT-16 email disposable (mailinator.com): 422', async () => {
    const res = await api.post('/register').set(json).send({ ...valid, email: 'dewi@mailinator.com' })
    expect(res.status).toBe(422)
    expect(res.body.errors.email[0]).toMatch(/disposable/i)
  })

  test.each([
    ['tanpa simbol', 'Rahasia123'],
    ['tanpa huruf besar', 'rahasia@123'],
    ['kurang dari 8 karakter', 'Ra@1'],
  ])('UT-17 password lemah (%s): 422', async (_k, password) => {
    const res = await api.post('/register').set(json).send({ ...valid, password, password_confirmation: password })
    expect(res.status).toBe(422)
    expect(res.body.errors).toHaveProperty('password')
  })

  test('UT-18 field role dikirim "admin": akun tetap dibuat sebagai user', async () => {
    await api.post('/register').set(json).send({ ...valid, role: 'admin' }).expect(201)
    expect((await one('select role from users where email=$1', [valid.email])).role).toBe('user')
  })
})

describe('POST /verify', () => {
  test('UT-19 OTP benar: 200, dapat token, akun terverifikasi', async () => {
    await api.post('/register').set(json).send(valid).expect(201)
    const res = await api.post('/verify').set(json).send({ email: valid.email, otp: await getOtp(valid.email) })
    expect(res.status).toBe(200)
    expect(res.body.token).toEqual(expect.any(String))
    expect((await one('select email_verified_at from users where email=$1', [valid.email])).email_verified_at).not.toBeNull()
  })

  test('UT-20 OTP kedaluwarsa: 422', async () => {
    await api.post('/register').set(json).send(valid).expect(201)
    await q("update users set verification_otp_expires_at = now() - interval '2 days' where email=$1", [valid.email])
    const res = await api.post('/verify').set(json).send({ email: valid.email, otp: await getOtp(valid.email) })
    expect(res.status).toBe(422)
    expect(res.body.errors.otp[0]).toMatch(/kadaluwarsa/i)
  })

  test('UT-21 percobaan OTP salah berulang (20 kali) harus dibatasi: 429', async () => {
    await api.post('/register').set(json).send(valid).expect(201)
    const otp = await getOtp(valid.email)
    const salah = otp === '000000' ? '111111' : '000000'
    const statuses = []
    for (let i = 0; i < 20; i++) statuses.push((await api.post('/verify').set(json).send({ email: valid.email, otp: salah })).status)
    expect(statuses).toContain(429)
  })
})

describe('POST /login', () => {
  test('UT-22 admin dengan kredensial benar: 200 dan token', async () => {
    const res = await api.post('/login').set(json).send({ email: ACCOUNTS.admin.email, password: ACCOUNTS.admin.password })
    expect(res.status).toBe(200)
    expect(res.body.token).toEqual(expect.any(String))
    expect(res.body.user.role).toBe('admin')
    expect(res.body.user).not.toHaveProperty('password')
  })

  test('UT-23 password salah: 422 tanpa token', async () => {
    const res = await api.post('/login').set(json).send({ email: ACCOUNTS.admin.email, password: 'SalahBanget@1' })
    expect(res.status).toBe(422)
    expect(res.body).not.toHaveProperty('token')
  })

  test('UT-24 penyewa login dari perangkat baru: 403 dan diminta OTP', async () => {
    const res = await api.post('/login').set(json).send({ email: ACCOUNTS.tenant.email, password: ACCOUNTS.tenant.password })
    expect(res.status).toBe(403)
    expect(res.body.unverified).toBe(true)
    expect(res.body).not.toHaveProperty('token')
  })
})

describe('Sesi dan reset password', () => {
  test('UT-25 GET /me tanpa token: 401', async () => {
    const res = await api.get('/me').set(json)
    expect(res.status).toBe(401)
  })

  test('UT-26 GET /me tanpa token dan tanpa header Accept: tetap 401, bukan error server', async () => {
    const res = await api.get('/me')
    expect(res.status).toBe(401)
  })

  test('UT-27 POST /logout membuat token lama tidak berlaku', async () => {
    const t = await tokenFor('tenant')
    await api.get('/me').set(bearer(t)).expect(200)
    await api.post('/logout').set(bearer(t)).expect(200)
    await api.get('/me').set(bearer(t)).expect(401)
  })

  test('UT-28 reset password dengan OTP benar: password baru bisa dipakai login', async () => {
    const email = ACCOUNTS.admin.email
    await api.post('/forgot-password').set(json).send({ email }).expect(200)
    const baru = 'PasswordBaru@1'
    await api.post('/reset-password').set(json).send({ email, otp: await getOtp(email), password: baru, password_confirmation: baru }).expect(200)
    await api.post('/login').set(json).send({ email, password: baru }).expect(200)
  })
})
