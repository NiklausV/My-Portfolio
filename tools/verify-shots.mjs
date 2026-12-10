// Verifies the production build: serves dist/, screenshots each section, checks key text + resume PDF.
// usage: npm run build && node tools/verify-shots.mjs <out-dir>
import { preview } from 'vite'
import { chromium } from 'playwright'

const OUT = process.argv[2] || './verify-shots'
const server = await preview({ preview: { port: 4173, strictPort: true } })
const url = 'http://localhost:4173/My-Portfolio/'
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push('pageerror: ' + e.message))
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
page.on('requestfailed', r => errors.push('requestfailed: ' + r.url()))
await page.goto(url, { waitUntil: 'networkidle' })

// Scroll through the page so every FadeIn (once: true) has fired.
const total = await page.evaluate(() => document.body.scrollHeight)
for (let y = 0; y < total; y += 600) {
  await page.evaluate(v => window.scrollTo(0, v), y)
  await page.waitForTimeout(120)
}
await page.evaluate(() => window.scrollTo(0, 0))
await page.waitForTimeout(800)

const shots = ['home', 'founder', 'about', 'experience', 'projects', 'contact']
for (const id of shots) {
  const loc = page.locator('#' + id)
  await loc.scrollIntoViewIfNeeded()
  await page.waitForTimeout(700)
  await loc.screenshot({ path: `${OUT}/${id}.png` })
  console.log('shot', id)
}
// Sanity: text checks
const text = await page.evaluate(() => document.body.innerText)
for (const needle of ['Vextora AI Solutions', 'IronOS', 'Graduated Dec 2026', 'Software Engineer & Founder', 'Lead Software Engineer & Founder', 'What building it taught me', 'Azure', 'Resume (PDF)',
  'WGU Excellence Award', 'AWS Certified Cloud Practitioner', 'ITIL 4 Foundation', 'Featured Credentials', 'Leadership & Ownership', 'built alongside senior developers']) {
  console.log(text.includes(needle) ? 'OK  ' : 'MISS', needle)
}
// Stale claims that must stay off the page (the resume no longer says them).
for (const stale of ['Expected Jan 2027', 'CompTIA', 'wellness', 'Crunchyroll', 'student']) {
  console.log(text.includes(stale) ? 'MISS still shows' : 'OK   absent', stale)
}
// Certificate viewer: every card opens its full-size image, Escape closes it.
const viewButtons = page.getByRole('button', { name: 'View certificate' })
const nCerts = await viewButtons.count()
console.log('certificate cards:', nCerts)
for (let i = 0; i < nCerts; i++) {
  await viewButtons.nth(i).scrollIntoViewIfNeeded()
  await viewButtons.nth(i).click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  const img = dialog.locator('img')
  await img.evaluate(el => el.complete || new Promise(r => { el.onload = r; el.onerror = r }))
  const w = await img.evaluate(el => el.naturalWidth)
  if (i === 0) { await page.waitForTimeout(400); await page.screenshot({ path: `${OUT}/viewer.png` }) }
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  console.log(w >= 1600 ? 'OK  ' : 'MISS', 'viewer image', i, 'naturalWidth', w)
}
const pdf = await page.request.get(url + 'Mustafa-Hadi-Resume.pdf')
console.log('resume pdf status', pdf.status(), 'bytes', (await pdf.body()).length)
// Every resume link on the page must serve that same PDF (no stale .docx or old copies).
const pdfBytes = (await pdf.body()).length
const resumeHrefs = [...new Set(await page.$$eval('a[href*="Mustafa-Hadi-Resume"]', as => as.map(a => a.href)))]
console.log('resume links found:', resumeHrefs.length)
for (const href of resumeHrefs) {
  const r = await page.request.get(href)
  const ok = r.status() === 200 && href.includes('.pdf') && (await r.body()).length === pdfBytes
  console.log(ok ? 'OK  ' : 'MISS', 'resume link', href.replace(url, ''))
}
// Live sites linked beside Vextora in the Founder section must be on the page and reachable.
for (const site of ['https://vextora-ai-solutions.vercel.app', 'https://palmtree-landscape.vercel.app', 'https://next-level-research-preview.vercel.app']) {
  const linked = await page.locator(`#founder a[href="${site}"]`).count()
  const r = await page.request.get(site, { timeout: 20000 }).catch(() => null)
  console.log(linked && r && r.status() === 200 ? 'OK  ' : 'MISS', 'founder link', site, r ? r.status() : 'no response')
}
// Certification dates are year-only.
const certYears = await page.$$eval('#about li .mono', els => els.map(e => e.textContent.trim()))
console.log(certYears.length && certYears.every(y => /^\d{4}$/.test(y)) ? 'OK  ' : 'MISS', 'cert dates year-only', certYears.join(','))
console.log('title:', await page.title())
console.log('errors:', errors.length ? errors : 'none')
await browser.close()
await new Promise(r => server.httpServer.close(r))
