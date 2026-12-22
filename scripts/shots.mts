import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { byLabel, bySel, byText, demoPresetFor, rowOf, seedDemoPreset, workspaceName, type Page, type Pilot, type SceneContext } from '@miorin/dsh-plugin-shots'

const workspace = rowOf('workspace:')

function stage({ locale, pick }: SceneContext) {
  const demoPreset = demoPresetFor(locale)
  const choice = byText(`${pick('默认', 'Default')} · ${demoPreset.name}`, '[role^="menuitem"]')
  const selected = byText(`${demoPreset.name} ✓`, '[role^="menuitem"]')
  return {
    demoPreset, choice,
    action: byLabel(pick(`工作区“${workspaceName(locale)}”的操作`, `Workspace actions for ${workspaceName(locale)}`)),
    menu: `(${choice})?.closest('[role="menu"]')`,
    submenu: `(${selected})?.closest('[role="menu"]')`,
    newTaskPreset: bySel(`button[title="${pick('选择新任务使用的 Agent 预设', 'Choose the agent preset for your new task')}"]`),
  }
}

async function openMenu(page: Page, { action, choice }: ReturnType<typeof stage>) {
  await page.waitFor(`Boolean(${workspace})`)
  await page.hover(workspace)
  await page.waitFor(`Boolean(${action})`)
  assert.equal(typeof await page.click(action), 'object', 'Could not open workspace actions')
  await page.waitFor(`Boolean(${choice})`)
}

const pilot: Pilot = {
  locales: ['zh', 'en'],
  async seed({ home, workspace }, { locale }) {
    await seedDemoPreset(home, false, locale)
    await mkdir(join(workspace, '.dsh'), { recursive: true })
    await writeFile(join(workspace, '.dsh', 'agent-preset.json'), JSON.stringify({ agentPreset: demoPresetFor(locale).id }) + '\n')
  },
  scenes: [
    {
      id: 'entry',
      async capture(page, context) {
        const scene = stage(context)
        const { action, choice, menu } = scene
        await openMenu(page, scene)
        const witness = await page.waitFor(`(() => {
          const item = ${choice}
          return item && { workspace: (${action})?.getAttribute('aria-label'), item: item.innerText.trim() }
        })()`)
        return { finder: menu, padding: 10, isolate: true, witness }
      },
    },
    {
      id: 'main',
      async capture(page, context) {
        const { pick } = context
        const scene = stage(context)
        const { demoPreset, choice, submenu, newTaskPreset } = scene
        if (!(await page.eval(`Boolean(${choice})`))) await openMenu(page, scene)
        assert.equal(typeof await page.hover(choice), 'object', 'Could not reveal the workspace preset choices')
        const witness = await page.waitFor(`(() => {
          const popup = ${submenu}
          const parent = ${choice}
          if (!popup || !parent) return false
          const items = [...popup.querySelectorAll('[role^="menuitem"]')].map(el => el.innerText.trim())
          const checked = items.filter(text => text.endsWith('✓'))
          const global = items.find(text => text.startsWith(${JSON.stringify(pick('使用全局默认', 'Use global default'))}))
          const newTaskPreset = (${newTaskPreset})?.innerText.trim()
          if (checked.length !== 1 || checked[0] !== ${JSON.stringify(`${demoPreset.name} ✓`)} || !global?.includes(${JSON.stringify(pick('标准模式', 'Standard mode'))})
            || newTaskPreset !== ${JSON.stringify(demoPreset.name)}) return false
          return { preset: parent.innerText.trim(), newTaskPreset, global, checked: checked[0], items }
        })()`)
        return { finder: submenu, padding: 10, isolate: true, witness }
      },
    },
  ],
}

export default pilot
