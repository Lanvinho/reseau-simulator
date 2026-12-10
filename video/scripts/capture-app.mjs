import puppeteer from 'puppeteer-core'
import fs from 'node:fs'
import path from 'node:path'

const OUT = process.argv[2]
fs.mkdirSync(OUT, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--hide-scrollbars', '--force-color-profile=srgb', '--disable-lcd-text'],
})

const page = await browser.newPage()
await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 2 })
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[console]', m.text())
})
await page.goto('http://localhost:4173/', { waitUntil: 'networkidle0' })
await page.waitForSelector('.game-screen', { timeout: 20000 })
await sleep(1500)

async function shot(name) {
  await page.screenshot({ path: path.join(OUT, name) })
  console.log('shot', name)
}

async function chooseLab(id) {
  await page.select('#game-lab-select', id)
  await sleep(1400)
}

async function playerPos() {
  return page.$eval('.technician', (el) => ({
    x: parseFloat(el.style.left),
    y: parseFloat(el.style.top),
  }))
}

async function walkTo(tx, ty, tolerance = 1.2) {
  let stuck = 0
  let last = null
  for (let i = 0; i < 700; i++) {
    const pos = await playerPos()
    const dx = tx - pos.x
    const dy = ty - pos.y
    if (Math.hypot(dx, dy) <= tolerance) return true
    if (last && Math.hypot(pos.x - last.x, pos.y - last.y) < 0.05) stuck++
    else stuck = 0
    last = pos
    if (stuck > 8) return false
    const key =
      Math.abs(dx) > Math.abs(dy)
        ? dx > 0
          ? 'ArrowRight'
          : 'ArrowLeft'
        : dy > 0
          ? 'ArrowDown'
          : 'ArrowUp'
    await page.keyboard.down(key)
    await sleep(60)
    await page.keyboard.up(key)
  }
  return false
}

async function nudgeUntilNear(devicePos) {
  for (let i = 0; i < 40; i++) {
    if (await page.$('.proximity-action')) return true
    const pos = await playerPos()
    const dx = devicePos.x - pos.x
    const dy = devicePos.y - pos.y
    const key =
      Math.abs(dx) > Math.abs(dy)
        ? dx > 0
          ? 'ArrowRight'
          : 'ArrowLeft'
        : dy > 0
          ? 'ArrowDown'
          : 'ArrowUp'
    await page.keyboard.down(key)
    await sleep(60)
    await page.keyboard.up(key)
    await sleep(80)
  }
  return Boolean(await page.$('.proximity-action'))
}

async function openDevice(device, px, py, devicePos) {
  await walkTo(px, py)
  await sleep(150)
  let near = Boolean(await page.$('.proximity-action'))
  if (!near) near = await nudgeUntilNear(devicePos)
  if (!near) console.log('no proximity action near', device, await playerPos())
  await page.keyboard.press('e')
  await page.waitForSelector('.device-modal', { timeout: 5000 })
  await sleep(1000)
  return near
}

async function typeCommand(cmd, selector = '.ios-command-form input') {
  await page.click(selector)
  await page.type(selector, cmd, { delay: 18 })
  await page.keyboard.press('Enter')
  await sleep(260)
}

// --- 1. Écran d'accueil jeu (labo fondamentaux) ------------------------------
await shot('01-fundamentals.png')

// --- 2. Différents labos ------------------------------------------------------
const labs = [
  ['switching', '02-switching.png'],
  ['routing', '03-routing.png'],
  ['services', '04-services.png'],
  ['security', '05-security.png'],
  ['troubleshooting', '06-troubleshooting.png'],
  ['exam', '07-exam.png'],
]
for (const [id, file] of labs) {
  try {
    await chooseLab(id)
    await shot(file)
  } catch (e) {
    console.log('lab failed', id, e.message)
  }
}

// --- 3. Console IOS d'un routeur (labo routage) ------------------------------
await chooseLab('routing')
await sleep(400)
await openDevice('r1', 38 - 11, 34 + 5, { x: 38, y: 34 })
await shot('08-device-modal.png')
const cmds = [
  'enable',
  'configure terminal',
  'interface g0/0',
  'ip address 192.168.10.1 255.255.255.0',
  'no shutdown',
  'end',
  'show ip interface brief',
  'show ip route',
]
for (const c of cmds) await typeCommand(c)
await sleep(500)
await shot('09-terminal-ios.png')
await page.keyboard.press('Escape')
await sleep(500)

// --- 4. Console d'un switch (VLAN) ------------------------------------------
await chooseLab('switching')
await sleep(400)
await openDevice('sw1', 36 - 10, 46 + 4, { x: 36, y: 46 })
for (const c of ['enable', 'show vlan brief', 'show interfaces trunk']) await typeCommand(c)
await sleep(400)
await shot('10-terminal-switch.png')
await page.keyboard.press('Escape')
await sleep(400)

// --- 5. Poste client / DHCP (labo services) ---------------------------------
await chooseLab('services')
await sleep(400)
await openDevice('pc1', 62 - 10, 82 + 4, { x: 62, y: 82 })
for (const c of ['ipconfig', 'ping 192.168.40.10', 'nslookup www.netlab.local']) await typeCommand(c)
await sleep(400)
await shot('11-pc-workstation.png')
await page.keyboard.press('Escape')
await sleep(400)

// --- 6. Vue technique --------------------------------------------------------
await chooseLab('fundamentals')
await sleep(400)
const classic = await page.$('.classic-view-button')
if (classic) {
  await classic.click()
  await sleep(1300)
  await shot('12-classic-view.png')
}

await browser.close()
console.log('DONE')
