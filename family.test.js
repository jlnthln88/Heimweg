const test = require('node:test')
const assert = require('node:assert/strict')
const {generateKeyPairSync,sign,randomBytes} = require('node:crypto')
const {authorized} = require('./family-server')

function deviceKey() {
  const {publicKey,privateKey} = generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  const {x,y} = publicKey.export({format:'jwk'})
  const coord = value => Buffer.from(value,'base64url').toString('hex')
  return {
    id:'04'+coord(x)+coord(y),
    sign: text => sign('sha256',Buffer.from(text),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('hex')
  }
}

const founder = deviceKey(), guest = deviceKey(), other = deviceKey()
const root = founder.id, device = guest.id, session = deviceKey().id
const nonce = randomBytes(32).toString('hex')
const grant = founder.sign(['heimweg:v1:member',root,device].join(':'))
function login(signer,certificate) {
  const signature = signer.sign(['heimweg:v1','join',nonce,signer.id,root+session].join(':'))
  return {root,session,device:signer.id,grant:certificate,signature}
}
const approved = login(guest,grant)

test('founder and approved device can authenticate',() => {
  assert.ok(authorized(login(founder,''),nonce))
  assert.ok(authorized(approved,nonce))
})

test('membership requires a grant for this exact device from this founder',() => {
  assert.equal(authorized(login(guest,''),nonce),false)
  assert.equal(authorized(login(other,grant),nonce),false)
  const wrongIssuer = other.sign(['heimweg:v1:member',root,device].join(':'))
  assert.equal(authorized(login(guest,wrongIssuer),nonce),false)
})

test('each connection must prove possession of the approved key and bind the new session',() => {
  assert.equal(authorized({...approved,signature:''},nonce),false)
  assert.equal(authorized(approved,randomBytes(32).toString('hex')),false)
  assert.equal(authorized({...approved,session:deviceKey().id},nonce),false)
})
