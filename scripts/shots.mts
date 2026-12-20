import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { byLabel, bySel, byText, demoPreset, rowOf, seedDemoPreset, type Page, type Pilot } from '@miorin/dsh-plugin-shots'

const workspace = rowOf('workspace:')
const action = byLabel('工作区“演示工作区”的操作')
const choice = byText(`默认 · ${demoPreset.name}`, '[role^="menuitem"]')
const menu = `(${choice})?.closest('[role="menu"]')`
const selected = byText(`${demoPreset.name} ✓`, '[role^="menuitem"]')
const submenu = `(${selected})?.closest('[role="menu"]')`
const newTaskPreset = bySel('button[title="选择新任务使用的 Agent 预设"]')

async function openMenu(page: Page) {
  await page.waitFor(`Boolean(${workspace})`)
  await page.hover(workspace)
  await page.waitFor(`Boolean(${action})`)
  assert.equal(typeof await page.click(action), 'object', 'Could not open workspace actions')
  await page.waitFor(`Boolean(${choice})`)
}

const pilot: Pilot = {
  async seed({ home, workspace }) {
    await seedDemoPreset(home)
    await mkdir(join(workspace, '.dsh'), { recursive: true })
    await writeFile(join(workspace, '.dsh', 'agent-preset.json'), JSON.stringify({ agentPreset: demoPreset.id }) + '\n')
  },
  scenes: [
    {
      id: 'entry',
      async capture(page) {
        await openMenu(page)
        const witness = await page.waitFor(`(() => {
          const item = ${choice}
          return item && { workspace: (${action})?.getAttribute('aria-label'), item: item.innerText.trim() }
        })()`)
        return { finder: menu, padding: 10, isolate: true, witness }
      },
    },
    {
      id: 'main',
      async capture(page) {
        if (!(await page.eval(`Boolean(${choice})`))) await openMenu(page)
        assert.equal(typeof await page.hover(choice), 'object', 'Could not reveal the workspace preset choices')
        const witness = await page.waitFor(`(() => {
          const popup = ${submenu}
          const parent = ${choice}
          if (!popup || !parent) return false
          const items = [...popup.querySelectorAll('[role^="menuitem"]')].map(el => el.innerText.trim())
          const checked = items.filter(text => text.endsWith('✓'))
          const global = items.find(text => text.startsWith('使用全局默认'))
          const newTaskPreset = (${newTaskPreset})?.innerText.trim()
          if (checked.length !== 1 || checked[0] !== ${JSON.stringify(`${demoPreset.name} ✓`)} || !global?.includes('标准模式')
            || newTaskPreset !== ${JSON.stringify(demoPreset.name)}) return false
          return { preset: parent.innerText.trim(), newTaskPreset, global, checked: checked[0], items }
        })()`)
        return { finder: submenu, padding: 10, isolate: true, witness }
      },
    },
  ],
}

export default pilot
