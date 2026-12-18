// E2E: perjalanan akun (daftar, OTP, login, proteksi halaman, reset password)
const { test, expect } = require('@playwright/test')
const { resetDb, getOtp } = require('../helpers/db')
const { sessionAs, trustDevice, fillLogin } = require('../helpers/browser')
const { ACCOUNTS } = require('../config')

test.beforeEach(resetDb)

test('E2E-01 pengunjung baru mendaftar, memasukkan OTP, lalu masuk ke beranda', async ({ page }) => {
  await page.goto('/register')
  await page.getByLabel('Nama Lengkap').fill('Dewi Penyewa')
  await page.getByLabel('Email').fill('dewi@sikos.test')
  await page.getByLabel('Nomor WhatsApp').fill('081234567890')
  await page.getByLabel('Password', { exact: true }).fill('Rahasia@123')
  await page.getByLabel('Ulangi').fill('Rahasia@123')
  await page.getByRole('button', { name: 'Daftar Sekarang' }).click()
  await expect(page).toHaveURL(/\/verify$/)
  await expect(page.getByText('dewi@sikos.test')).toBeVisible()
  await page.getByLabel('Kode OTP').fill(await getOtp('dewi@sikos.test'))
  await page.getByRole('button', { name: 'Verifikasi Akun' }).click()
  await expect(page.getByRole('heading', { name: 'Verifikasi Berhasil!' })).toBeVisible()
  await expect(page).toHaveURL('/')
  expect(await page.evaluate(() => localStorage.getItem('token'))).toBeTruthy()
})

test('E2E-02 form daftar menolak password lemah dan menampilkan pesan', async ({ page }) => {
  await page.goto('/register')
  await page.getByLabel('Nama Lengkap').fill('Dewi Penyewa')
  await page.getByLabel('Email').fill('dewi@sikos.test')
  await page.getByLabel('Nomor WhatsApp').fill('081234567890')
  await page.getByLabel('Password', { exact: true }).fill('rahasia123')
  await page.getByLabel('Ulangi').fill('rahasia123')
  await page.getByRole('button', { name: 'Daftar Sekarang' }).click()
  await expect(page.getByText('Password harus mengandung minimal satu huruf besar.').first()).toBeVisible()
  await expect(page).toHaveURL(/\/register$/)
})

test('E2E-03 login dengan password salah menampilkan pesan error', async ({ page }) => {
  await page.goto('/login')
  await fillLogin(page, 'admin', { password: 'SalahBanget@1', admin: true })
  await expect(page.getByText('Email atau password salah.')).toBeVisible()
  await expect(page).toHaveURL(/\/login$/)
})

test('E2E-04 penyewa login dari perangkat baru diminta OTP, lalu berhasil masuk', async ({ page }) => {
  await page.goto('/login')
  await fillLogin(page, 'tenant')
  await expect(page).toHaveURL(/\/verify$/)
  await page.getByLabel('Kode OTP').fill(await getOtp(ACCOUNTS.tenant.email))
  await page.getByRole('button', { name: 'Verifikasi Akun' }).click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('button', { name: /Keluar/ }).first()).toBeVisible()
})

test('E2E-05 admin login langsung masuk ke dashboard', async ({ page }) => {
  await page.goto('/login')
  await fillLogin(page, 'admin', { admin: true })
  await expect(page).toHaveURL(/\/dashboard/)
  await expect(page.getByText('Dashboard Admin').first()).toBeVisible()
})

test('E2E-06 penyewa yang membuka /dashboard dikembalikan ke beranda', async ({ page, context }) => {
  await sessionAs(context, 'tenant')
  await page.goto('/dashboard')
  await expect(page).toHaveURL('/')
  await expect(page.getByText('Dashboard Admin')).toHaveCount(0)
})

test('E2E-07 lupa password: minta OTP, buat password baru, login dengan password baru', async ({ page }) => {
  const baru = 'PasswordBaru@1'
  await page.goto('/forgot-password')
  await page.locator('#email').fill(ACCOUNTS.tenant.email)
  await page.locator('form button[type=submit]').click()
  await expect(page.locator('#otp')).toBeVisible()
  await page.locator('#otp').fill(await getOtp(ACCOUNTS.tenant.email))
  await page.locator('#password').fill(baru)
  await page.locator('#passwordConfirmation').fill(baru)
  await page.locator('form button[type=submit]').click()
  await expect(page).toHaveURL(/\/login$/)
  await trustDevice(page, 'tenant')
  await fillLogin(page, 'tenant', { password: baru })
  await expect(page).toHaveURL('/')
})
