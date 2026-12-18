const supertest = require('supertest')
const cfg = require('../config')

const api = supertest(cfg.API)
const bearer = (token) => ({ Authorization: `Bearer ${token}`, Accept: 'application/json' })
const json = { Accept: 'application/json' }

module.exports = { api, bearer, json }
