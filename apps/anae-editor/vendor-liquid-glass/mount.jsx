// Vue owns editor state. Only this small toolbar is mounted by React.
import { createRoot } from 'react-dom/client'
import { GlassButtonGroup, GlassButtonGroupItem as Item, GlassButtonGroupSeparator as Divider } from './glass-button-group'

function Icon({d}) {
  return <svg aria-hidden="true" viewBox="0 0 20 20"><path d={d}/></svg>
}

export function mount(target) {
  const root = createRoot(target)
  return {
    update(p) {
      root.render(
        <GlassButtonGroup aria-label={p.label} className="script-actions">
          <GlassButtonGroup className="script-glass bg-anae">
            <Item id="auto-script" reveal={p.autoLabel} aria-label={p.autoLabel} aria-pressed={p.auto}
                  onClick={p.toggle}><Icon d="M11 2 4 11h5l-1 7 8-10h-6z"/></Item>
            <Divider/>
            <Item id="reload-script" reveal={p.reloadLabel} aria-label={p.reloadLabel} disabled={p.saving}
                  onClick={p.reload}><Icon d="M4 8a6.5 6.5 0 1 1 .5 5M4 3v5h5"/></Item>
          </GlassButtonGroup>
          <GlassButtonGroup className="script-glass bg-anae">
            <Item id="apply-script" aria-label={p.applyLabel} reveal={p.applyLabel} aria-keyshortcuts="Control+Enter Meta+Enter"
                  disabled={p.disabled} onClick={p.apply}><Icon d="M5 3 16 10 5 17Z"/></Item>
          </GlassButtonGroup>
        </GlassButtonGroup>
      )
    },
    dispose() { root.unmount() }
  }
}
