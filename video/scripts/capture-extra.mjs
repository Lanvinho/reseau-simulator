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
await page.goto('http://localhost:4173/', { waitUntil: 'networkidle0' })
await page.waitForSelector('.game-screen', { timeout: 20000 })
await sleep(1400)

async function shot(name) {
  await page.screenshot({ path: path.join(OUT, name) })
  console.log('shot', name)
}
async function chooseLab(id) {
  await page.select('#game-lab-select', id)
  await sleep(1300)
}
async function playerPos() {
  return page.$eval('.technician', (el) => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top) }))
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
    const key = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'ArrowRight' : 'ArrowLeft') : (dy > 0 ? 'ArrowDown' : 'ArrowUp')
    await page.keyboard.down(key)
    await sleep(60)
    await page.keyboard.up(key)
  }
  return false
}
async function nudgeUntilNear(pos) {
  for (let i = 0; i < 40; i++) {
    if (await page.$('.proximity-action')) return true
    const p = await playerPos()
    const dx = pos.x - p.x
    const dy = pos.y - p.y
    const key = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'ArrowRight' : 'ArrowLeft') : (dy > 0 ? 'ArrowDown' : 'ArrowUp')
    await page.keyboard.down(key)
    await sleep(60)
    await page.keyboard.up(key)
    await sleep(80)
  }
  return Boolean(await page.$('.proximity-action'))
}
async function openDevice(name, px, py, pos) {
  await walkTo(px, py)
  await sleep(150)
  if (!(await page.$('.proximity-action'))) {
    if (!(await nudgeUntilNear(pos))) console.log('not near', name, await playerPos())
  }
  await page.keyboard.press('e')
  await page.waitForSelector('.device-modal', { timeout: 5000 })
  await sleep(900)
}
async function typeCommand(cmd, selector = '.ios-command-form input') {
  await page.click(selector)
  await page.type(selector, cmd, { delay: 16 })
  await page.keyboard.press('Enter')
  await sleep(240)
}



for (const [id, file] of [
  ['intervlan', '13-intervlan.png'],
  ['automation', '14-automation.png'],
  ['campus', '15-campus.png'],
  ['multisite', '16-multisite.png'],
]) {
  await chooseLab(id)
  await shot(file)
}

// Console PC avec requête API REST / JSON
await chooseLab('automation')
await sleep(400)
await openDevice('pc1', 9, 71, { x: 18, y: 66 })
for (const c of ['ipconfig', 'curl http://192.168.1.50/api/devices']) await typeCommand(c)
await sleep(400)
await page.$eval('.pc-console', (el) => { el.scrollTop = el.scrollHeight })
await sleep(250)
await shot('17-api-json.png')

await browser.close()
console.log('DONE')
