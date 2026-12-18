const crypto = require('crypto')
const { expect } = require('@playwright/test')
const { one, q, tokenFor } = require('./db')
const { ACCOUNTS, WEB, SOCKET } = require('../config')
const { io } = require('socket.io-client')

// Masuk tanpa melewati form login (untuk skenario yang tidak menguji login).
async function sessionAs(context, key) {
  const token = await tokenFor(key)
  const user = await one('select id,name,email,role,phone from users where email=$1', [ACCOUNTS[key].email])
  user.id = Number(user.id)
  await context.addInitScript(([t, u, origin]) => {
    if (location.origin !== origin) return
    if (!sessionStorage.getItem('__seeded')) {
      localStorage.setItem('token', t)
      localStorage.setItem('user', u)
      sessionStorage.setItem('__seeded', '1')
    }
  }, [token, JSON.stringify(user), WEB])
  return token
}

// Mendaftarkan browser ini sebagai perangkat yang sudah dikenal, supaya login tidak meminta OTP.
async function trustDevice(page, key) {
  const ua = await page.evaluate(() => navigator.userAgent)
  const device = crypto.createHash('md5').update(`127.0.0.1|${ua}`).digest('hex')
  await q('update users set known_devices=$1 where email=$2', [JSON.stringify([device]), ACCOUNTS[key].email])
}

async function fillLogin(page, key, { password, admin = false } = {}) {
  if (admin) await page.getByRole('button', { name: /^Admin/ }).click()
  await page.getByLabel('Email').fill(ACCOUNTS[key].email)
  await page.locator('#password').fill(password ?? ACCOUNTS[key].password)
  await page.getByRole('button', { name: 'Masuk', exact: true }).click()
}

// Klien Socket.IO dengan pencatat event
async function connectSocket(token) {
  const socket = io(SOCKET, { auth: { token }, transports: ['websocket'], reconnection: false })
  const events = []
  socket.onAny((name, data) => events.push({ name, data }))
  await new Promise((res, rej) => { socket.once('connect', res); socket.once('connect_error', rej) })
  const waitEvent = async (name, match = () => true) => {
    await expect.poll(() => events.some((e) => e.name === name && match(e.data)), { message: `menunggu event ${name}`, timeout: 5000 }).toBe(true)
    return events.find((e) => e.name === name && match(e.data)).data
  }
  const ask = (name, data = {}) => new Promise((res) => socket.emit(name, data, res))
  return { socket, events, waitEvent, ask, close: () => socket.close() }
}

module.exports = { sessionAs, trustDevice, fillLogin, connectSocket }
