/**
 * dsh-lceda-carrier · 浏览器半（载板工坊面板 + 插件详情配置卡）
 *
 * 数据只经本插件宿主半的 HTTP 接口读取/离线校验：
 *   GET  /lceda-carrier/status
 *   GET  /lceda-carrier/catalog
 *   POST /lceda-carrier/validate      （纯离线，不碰嘉立创 EDA）
 *   POST /lceda-carrier/env-check     （仅用户点击「环境体检」按钮时触发）
 */
window.__ModuleLoader__.load({
  id: 'dsh-lceda-carrier',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PANEL_ID = 'lceda-carrier'
    const PKG_NAME = 'dsh-lceda-carrier'

    const C = {
      bg: 'var(--dsw-alias-bg-base, #ffffff)',
      l1: 'var(--dsw-alias-bg-layer-1, #f7f7f8)',
      l2: 'var(--dsw-alias-bg-layer-2, #f0f1f3)',
      border: 'var(--dsw-alias-border-l1, #e5e7eb)',
      text: 'var(--dsw-alias-label-primary, #1f2328)',
      muted: 'var(--dsw-alias-label-secondary, #6b7280)',
      brand: 'var(--dsw-alias-brand-primary, #4f46e5)',
      ok: 'var(--dsw-alias-state-success-primary, #16a34a)',
      err: 'var(--dsw-alias-state-error-primary, #dc2626)',
      warn: '#b45309',
    }

    const SAMPLE_PLAN = JSON.stringify({
      projectName: 'Demo_ESP32S3_插排板',
      slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }],
      nets: { GND: ['主控.GND'] },
    }, null, 2)

    const cardStyle = { background: C.l1, border: '1px solid ' + C.border, borderRadius: 10, padding: 14, marginBottom: 12 }
    const btnStyle = (primary, disabled) => ({
      background: primary ? C.brand : C.l2,
      color: primary ? '#fff' : C.text,
      border: '1px solid ' + (primary ? C.brand : C.border),
      borderRadius: 7, padding: '6px 12px', fontSize: 13, cursor: disabled ? 'not-allowed' : 'pointer',
      opacity: disabled ? 0.6 : 1,
    })
    const badge = (text, color) => h('span', {
      style: { display: 'inline-block', fontSize: 11, lineHeight: '18px', padding: '0 7px', borderRadius: 999, background: C.l2, color: color || C.muted, border: '1px solid ' + C.border, marginRight: 5 },
    }, text)

    function useFetchOnce(url, deps = []) {
      const [state, setState] = React.useState({ loading: true, data: null, error: null })
      const reload = React.useCallback(() => {
        let alive = true
        setState(s => ({ ...s, loading: true, error: null }))
        fetch(url, { cache: 'no-store' })
          .then(r => r.json())
          .then(d => { if (alive) setState({ loading: false, data: d, error: d && d.ok === false && d.error ? d.error : null }) })
          .catch(e => { if (alive) setState({ loading: false, data: null, error: String(e && e.message || e) }) })
        return () => { alive = false }
      }, [url, ...deps])
      React.useEffect(() => reload(), [reload])
      return [state, () => {
        setState(s => ({ ...s, loading: true }))
        fetch(url, { cache: 'no-store' }).then(r => r.json()).then(d => setState({ loading: false, data: d, error: null })).catch(e => setState({ loading: false, data: null, error: String(e) }))
      }]
    }

    function PanelIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 16
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        stroke: props?.active ? C.text : C.muted, strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, style: { display: 'block' },
      },
        h('rect', { x: 3, y: 7, width: 18, height: 10, rx: 2 }),
        h('path', { d: 'M7 7V4.5M11 7V4.5M15 7V4.5M7 17v2.5M11 17v2.5M15 17v2.5' }),
        h('path', { d: 'M8.5 12h2.5m2 0h2.5', stroke: props?.active ? C.brand : C.muted }))
    }

    function StatusSummary({ status }) {
      if (!status || !status.data) return null
      const d = status.data
      return h('div', { style: cardStyle }, [
        h('div', { key: 't', style: { fontWeight: 600, fontSize: 14, marginBottom: 8 } }, '插件运行状态'),
        h('div', { key: 'b', style: { marginBottom: 8 } }, [
          badge('原生工具 ' + d.toolCount + ' 个', C.ok),
          badge('Skill：/' + d.skillSlashName, C.ok),
          ...((d.prompts || []).map(p => badge('/' + p.name))),
        ]),
        h('div', { key: 's', style: { fontSize: 12, color: C.muted, wordBreak: 'break-all' } }, [
          h('div', { key: '1' }, 'Skill 目录：' + (d.plugin && d.plugin.skillDir) + (d.plugin && d.plugin.skillExists ? '（已找到 SKILL.md，修改后自动刷新）' : '（未找到 SKILL.md！）')),
          h('div', { key: '2' }, '单条工具输出上限：' + (d.maxRenderChars || 0) + ' 字符（原生通道不受 MCP ~10KB 截断限制）'),
        ]),
      ])
    }

    function ValidatePanel() {
      const [text, setText] = React.useState(SAMPLE_PLAN)
      const [busy, setBusy] = React.useState(false)
      const [result, setResult] = React.useState(null)
      const [netErr, setNetErr] = React.useState(null)

      const run = () => {
        setBusy(true); setNetErr(null)
        fetch('/lceda-carrier/validate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ planText: text }),
        })
          .then(r => r.json())
          .then(d => { setResult(d); setBusy(false) })
          .catch(e => { setNetErr(String(e && e.message || e)); setBusy(false) })
      }

      const sectionList = (title, arr, renderItem, color) => {
        if (!arr || !arr.length) return null
        return h('div', { key: title, style: { ...cardStyle, borderColor: color || C.border } }, [
          h('div', { key: 'h', style: { fontWeight: 600, fontSize: 13, marginBottom: 6, color: color || C.text } }, title + '（' + arr.length + '）'),
          ...arr.slice(0, 40).map((it, i) => h('div', { key: i, style: { fontSize: 12, padding: '5px 0', borderTop: i ? '1px solid ' + C.border : 'none', whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, renderItem(it))),
        ])
      }

      const itemText = (x) => {
        if (typeof x === 'string') return x
        if (!x || typeof x !== 'object') return String(x)
        const head = [x.code, x.path].filter(Boolean).join(' · ')
        const body = x.message || x.hint || x.description || JSON.stringify(x)
        const hint = x.hint && x.message ? '\n建议：' + x.hint : ''
        return (head ? head + '\n' : '') + body + hint
      }

      return h('div', null, [
        h('div', { key: 'in', style: cardStyle }, [
          h('div', { key: 'lbl', style: { fontSize: 12, color: C.muted, marginBottom: 8 } }, '粘贴连线表 JSON（slots 插排卡槽 / blocks 电路区块 / nets 网络）。本页只做纯离线校验，绝不会打开或改动嘉立创 EDA。'),
          h('textarea', {
            value: text, onChange: e => setText(e.target.value), spellCheck: false,
            style: { width: '100%', minHeight: 210, boxSizing: 'border-box', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, padding: 10, borderRadius: 7, border: '1px solid ' + C.border, background: C.bg, color: C.text, resize: 'vertical' },
          }),
          h('div', { key: 'btns', style: { marginTop: 10, display: 'flex', gap: 8, alignItems: 'center' } }, [
            h('button', { key: 'go', type: 'button', disabled: busy, onClick: run, style: btnStyle(true, busy) }, busy ? '校验中…' : '离线校验连线表'),
            h('button', { key: 'reset', type: 'button', disabled: busy, onClick: () => { setText(SAMPLE_PLAN); setResult(null) }, style: btnStyle(false, busy) }, '填入示例'),
            netErr ? h('span', { key: 'ne', style: { color: C.err, fontSize: 12 } }, netErr) : null,
          ]),
        ]),
        result ? h('div', {
          key: 'sum',
          style: { ...cardStyle, borderColor: result.ok ? C.ok : C.err },
        }, [
          badge(result.ok ? '校验通过 ok=true' : '校验未通过', result.ok ? C.ok : C.err),
          result.parseError ? h('span', { key: 'pe', style: { color: C.err, fontSize: 12, marginLeft: 6 } }, result.error) : null,
          result.summary ? h('pre', { key: 's', style: { fontSize: 12, whiteSpace: 'pre-wrap', color: C.muted, marginTop: 8, marginBottom: 0 } }, typeof result.summary === 'string' ? result.summary : JSON.stringify(result.summary, null, 2)) : null,
        ]) : null,
        result ? sectionList('报错 issues / errors', (result.issues && result.issues.length ? result.issues : result.errors), itemText, C.err) : null,
        result ? sectionList('电气核算提醒 electricalChecks', result.electricalChecks, itemText, C.warn) : null,
        result ? sectionList('布局与端口净空提醒 layoutChecks', result.layoutChecks, itemText, C.warn) : null,
        result ? sectionList('其它提醒 warnings', result.warnings, itemText) : null,
      ])
    }

    function CatalogPanel() {
      const [cat] = useFetchOnce('/lceda-carrier/catalog')
      const [q, setQ] = React.useState('')
      const [tab, setTab] = React.useState('blocks')

      if (cat.loading) return h('div', { style: { color: C.muted, fontSize: 13 } }, '正在读取货架（纯本地 JSON，不开 EDA）…')
      if (cat.error || !cat.data || !cat.data.ok) return h('div', { style: { color: C.err, fontSize: 13 } }, '读取失败：' + (cat.error || '未知错误'))

      const blocksRaw = (cat.data.blocks && cat.data.blocks.blockPacks) || []
      const slotsRaw = (cat.data.slots && cat.data.slots.packs) || []
      const kw = q.trim().toLowerCase()
      const match = (obj) => !kw || JSON.stringify(obj).toLowerCase().includes(kw)
      const blocks = blocksRaw.filter(match)
      const slots = slotsRaw.filter(match)

      const renderBlock = (b) => {
        const ports = Array.isArray(b.ports) ? b.ports : (b.ports && typeof b.ports === 'object' ? Object.keys(b.ports).map(k => k) : [])
        return h('div', { key: b.id || b.packId, style: cardStyle }, [
          h('div', { key: 'n', style: { fontWeight: 600, fontSize: 13, marginBottom: 4 } }, (b.name || b.id) + '  '),
          h('div', { key: 'id', style: { fontSize: 12, color: C.muted, fontFamily: 'monospace', marginBottom: 6 } }, 'pack: "' + (b.id || b.packId) + '"'),
          h('div', { key: 'bd', style: { marginBottom: 6 } }, [
            badge(b.verifiedLevel && b.verifiedLevel.level ? b.verifiedLevel.level : (b.verifiedLevel || 'L0'), C.brand),
            b.pinoutVerified !== false ? badge('针序已核', C.ok) : badge('针序待核', C.warn),
            b.removableGroups && b.removableGroups.length ? badge('可裁剪 ' + b.removableGroups.length + ' 组') : null,
          ]),
          b.description || b.summary ? h('div', { key: 'ds', style: { fontSize: 12, color: C.text, marginBottom: 6 } }, b.description || b.summary) : null,
          ports.length ? h('div', { key: 'pt', style: { fontSize: 12, color: C.muted, wordBreak: 'break-word' } }, '对外端口：' + (typeof ports[0] === 'string' ? ports.join('、') : ports.map(p => p.name || JSON.stringify(p)).join('、'))) : null,
        ])
      }

      const renderSlot = (p) => h('div', { key: p.id, style: cardStyle }, [
        h('div', { key: 'n', style: { fontWeight: 600, fontSize: 13, marginBottom: 4 } }, (p.name || p.id)),
        h('div', { key: 'id', style: { fontSize: 12, color: C.muted, fontFamily: 'monospace', marginBottom: 6 } }, 'pack: "' + p.id + '"'),
        h('div', { key: 'bd', style: { marginBottom: 6 } }, [
          p.pinoutVerified !== false ? badge('针序已核', C.ok) : badge('针序待核', C.warn),
          p.mechanicsVerified !== false ? badge('机械尺寸已核', C.ok) : badge('孔数/机械待核', C.warn),
          p.verifiedLevel ? badge(p.verifiedLevel.level || p.verifiedLevel) : null,
        ]),
        p.description ? h('div', { key: 'ds', style: { fontSize: 12, color: C.muted, marginBottom: 6 } }, p.description) : null,
        Array.isArray(p.signals) && p.signals.length ? h('div', { key: 'sg', style: { fontSize: 12, color: C.muted, wordBreak: 'break-word' } }, '信号/脚名：' + p.signals.slice(0, 24).map(s => typeof s === 'string' ? s : (s.signal || s.name)).join('、') + (p.signals.length > 24 ? ' …' : '')) : null,
      ])

      return h('div', null, [
        h('div', { key: 'bar', style: { ...cardStyle, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } }, [
          h('button', { key: 'b', type: 'button', onClick: () => setTab('blocks'), style: btnStyle(tab === 'blocks') }, '电路区块包（' + blocks.length + '）'),
          h('button', { key: 's', type: 'button', onClick: () => setTab('slots'), style: btnStyle(tab === 'slots') }, '插排卡槽包（' + slots.length + '）'),
          h('input', {
            value: q, onChange: e => setQ(e.target.value), placeholder: '搜索包名 / 信号 / 电压 / 芯片…',
            style: { flex: 1, minWidth: 200, padding: '6px 10px', fontSize: 13, borderRadius: 7, border: '1px solid ' + C.border, background: C.bg, color: C.text },
          }),
        ]),
        tab === 'blocks' ? (blocks.length ? blocks.map(renderBlock) : h('div', { style: { color: C.muted } }, '没有匹配的区块包')) : (slots.length ? slots.map(renderSlot) : h('div', { style: { color: C.muted } }, '没有匹配的卡槽包')),
      ])
    }

    function ToolsPanel({ status }) {
      const [envBusy, setEnvBusy] = React.useState(false)
      const [envRes, setEnvRes] = React.useState(null)
      const [envErr, setEnvErr] = React.useState(null)
      const runEnv = () => {
        setEnvBusy(true); setEnvErr(null)
        fetch('/lceda-carrier/env-check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
          .then(r => r.json()).then(d => { setEnvRes(d); setEnvBusy(false) })
          .catch(e => { setEnvErr(String(e && e.message || e)); setEnvBusy(false) })
      }
      const d = status.data
      return h('div', null, [
        h('div', { key: 't', style: cardStyle }, [
          h('div', { style: { fontWeight: 600, fontSize: 14, marginBottom: 8 } }, '原生工具清单（在对话里直接可用）'),
          ...((d && d.tools) || []).map(t => h('div', { key: t.name, style: { fontSize: 12, padding: '5px 0', borderTop: '1px solid ' + C.border } }, [
            h('code', { style: { color: C.brand, fontWeight: 600 } }, t.name),
            h('span', { style: { color: C.muted, marginLeft: 8 } }, '（原 ' + t.mcpName + '）'),
            h('div', { style: { color: C.text, marginTop: 2 } }, t.blurb),
          ])),
        ]),
        h('div', { key: 's', style: cardStyle }, [
          h('div', { style: { fontWeight: 600, fontSize: 14, marginBottom: 8 } }, '可直接输入的斜杠流程 / Skill'),
          h('div', { style: { fontSize: 12, color: C.text, lineHeight: 1.9 } }, [
            h('div', { key: '1' }, [h('code', null, '/' + ((d && d.skillSlashName) || 'lceda-carrier')), ' —— 完整拼板 Skill（元器件常识、布局与布线铁律、连线表规范）']),
            ...((d && d.prompts) || []).map(p => h('div', { key: p.name }, [h('code', null, '/' + p.name), ' —— ' + p.description])),
          ]),
        ]),
        h('div', { key: 'e', style: cardStyle }, [
          h('div', { style: { fontWeight: 600, fontSize: 14, marginBottom: 6 } }, '嘉立创 EDA 环境体检'),
          h('div', { style: { fontSize: 12, color: C.muted, marginBottom: 8 } }, '默认不会自动探测 EDA。只有你点击下方按钮，才会调用只读的 check_environment 检查 lceda-pro.exe 路径与在线会话状态。'),
          h('button', { type: 'button', disabled: envBusy, onClick: runEnv, style: btnStyle(false, envBusy) }, envBusy ? '体检中（可能需几十秒）…' : '运行环境体检'),
          envErr ? h('div', { style: { color: C.err, fontSize: 12, marginTop: 8 } }, envErr) : null,
          envRes ? h('pre', { style: { fontSize: 11, background: C.bg, padding: 10, borderRadius: 6, overflow: 'auto', maxHeight: 360, marginTop: 10 } }, JSON.stringify(envRes, null, 2)) : null,
        ]),
      ])
    }

    function WorkshopPage() {
      const [status] = useFetchOnce('/lceda-carrier/status')
      const [tab, setTab] = React.useState('validate')
      return h('div', { style: { padding: '18px 22px', maxWidth: 980, margin: '0 auto', color: C.text, fontFamily: 'inherit', overflowY: 'auto', height: '100%', boxSizing: 'border-box' } }, [
        h('div', { key: 'hd', style: { marginBottom: 14 } }, [
          h('div', { style: { fontSize: 20, fontWeight: 700 } }, '载板工坊 · 嘉立创拼板'),
          h('div', { style: { fontSize: 12, color: C.muted, marginTop: 4 } }, 'dsh 原生插件 dsh-lceda-carrier：离线校验连线表、查插排卡槽与电路区块货架、核对工具与斜杠流程。'),
        ]),
        h('div', { key: 'tabs', style: { display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' } }, [
          h('button', { key: 'v', type: 'button', onClick: () => setTab('validate'), style: btnStyle(tab === 'validate') }, '连线表离线校验'),
          h('button', { key: 'c', type: 'button', onClick: () => setTab('catalog'), style: btnStyle(tab === 'catalog') }, '积木货架'),
          h('button', { key: 't', type: 'button', onClick: () => setTab('tools'), style: btnStyle(tab === 'tools') }, '工具、流程与环境'),
        ]),
        h(StatusSummary, { key: 'st', status }),
        tab === 'validate' ? h(ValidatePanel, { key: 'vp' }) : tab === 'catalog' ? h(CatalogPanel, { key: 'cp' }) : h(ToolsPanel, { key: 'tp', status }),
      ])
    }

    function ConfigCard() {
      const [status] = useFetchOnce('/lceda-carrier/status')
      return h('div', { style: { padding: 12, background: C.l1, border: '1px solid ' + C.border, borderRadius: 10, color: C.text } }, [
        h('div', { style: { fontWeight: 600, fontSize: 13, marginBottom: 6 } }, '嘉立创载板工坊（dsh-lceda-carrier）'),
        status.loading ? h('div', { style: { fontSize: 12, color: C.muted } }, '读取中…') : status.error || !status.data?.ok
          ? h('div', { style: { fontSize: 12, color: C.err } }, '宿主半接口未响应：' + (status.error || '未知错误'))
          : h('div', { style: { fontSize: 12, color: C.muted, lineHeight: 1.8 } }, [
            h('div', { key: '1' }, '已注册 ' + status.data.toolCount + ' 个原生工具（carrier_*，无 60s 超时墙）'),
            h('div', { key: '2' }, '已挂载 Skill /' + status.data.skillSlashName + ' 及 3 个斜杠流程模板'),
            h('div', { key: '3' }, '点击左侧边栏「载板工坊」图标可离线校验连线表、浏览积木货架。'),
          ]),
      ])
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 28, label: () => '载板工坊' },
          PanelIcon,
        ))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, WorkshopPage))
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config', key: PKG_NAME,
        }, ConfigCard))
      },
    }
  },
})
