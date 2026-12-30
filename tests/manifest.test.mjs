import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const read = (name) => fsp.readFile(path.join(root, name), 'utf8')
const exists = async (name) => {
  try { await fsp.access(path.join(root, name)); return true } catch { return false }
}

const pkg = JSON.parse(await read('package.json'))
assert.equal(pkg.name, '@local/dsh-appearance')
assert.equal(pkg.type, 'module')
assert.equal(pkg.private, true)
assert.equal(pkg.engines.dsh, '^0.4.0-rc.2')
assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
assert.equal(pkg.dsh.client.platform, 'web')
assert.equal(pkg.dsh.client.immediately, true)
assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-theme'))
assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings-general'))
assert.equal(pkg.exports['.'], './index.js')
assert.equal(pkg.exports['./client'], './client.js')
assert.equal(pkg.exports['./icon'], './icon.svg')
assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
assert.equal(pkg.exports['./package.json'], './package.json')

for (const file of ['index.js', 'client.js', 'src/store.js', 'cordis.patch.yml', 'icon.svg', 'locale/zh.json', 'locale/en.json', 'README.md', 'LICENSE']) {
  assert.equal(await exists(file), true, 'missing required file ' + file)
}
assert.ok(pkg.files.includes('index.js'))
assert.ok(pkg.files.includes('client.js'))
assert.ok(pkg.files.includes('src'))
assert.ok(pkg.files.includes('cordis.patch.yml'))
assert.ok(pkg.files.includes('locale'))
assert.ok(pkg.files.includes('icon.svg'))
assert.ok(pkg.files.includes('README.md'))
assert.ok(pkg.files.includes('LICENSE'))

const patch = await read('cordis.patch.yml')
assert.ok(patch.includes('- insert:'))
assert.ok(patch.includes('id: dsh-appearance'))
assert.ok(patch.includes("name: '@local/dsh-appearance'"))

const zh = JSON.parse(await read('locale/zh.json'))
const en = JSON.parse(await read('locale/en.json'))
for (const [name, locale] of [['zh', zh], ['en', en]]) {
  assert.equal(typeof locale.meta.title, 'string', name + ' title')
  assert.ok(locale.meta.title.length > 0)
  assert.equal(typeof locale.meta.description, 'string', name + ' description')
  assert.ok(locale.meta.description.length > 80)
  assert.equal(locale.meta.detail, undefined, 'README is the detail fallback; no preview document is declared')
}
assert.equal(zh.meta.title, '外观')
assert.equal(en.meta.title, 'Appearance')
assert.match(zh.meta.description, /设置 → 外观/u)
assert.match(zh.meta.description, /DSH_HOME\/storages\/dsh_appearance/u)
assert.match(en.meta.description, /Settings → Appearance/u)

const icon = await read('icon.svg')
const iconStat = await fsp.stat(path.join(root, 'icon.svg'))
assert.ok(iconStat.size <= 256 * 1024, 'icon must be <= 256 KiB')
assert.ok(icon.trimStart().startsWith('<svg'))
assert.ok(icon.includes('width="36"') && icon.includes('height="36"') && icon.includes('viewBox="0 0 36 36"'))
assert.ok(!/<script|<style|<foreignObject|<image\b|<text\b/i.test(icon), 'icon must be self-contained geometry')
assert.ok(!/\son[a-z]+\s*=/i.test(icon), 'icon must not carry event handlers')
const ids = [...icon.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1])
assert.equal(new Set(ids).size, ids.length, 'icon ids must be unique')

const readme = await read('README.md')
assert.match(readme, /Ctrl \+ 0/u)
assert.match(readme, /Ctrl/u)
assert.match(readme, /# 外观/u)

console.log('MANIFEST TESTS OK')
