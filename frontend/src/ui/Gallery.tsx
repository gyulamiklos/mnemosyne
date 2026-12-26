/**
 * Every shared piece in every state, for checking a look: `npm run dev`, then `/?gallery`.
 * Development only (main.tsx), so its words are not in the dictionaries. The names are invented.
 */
import { useRef, useState, type ReactNode } from 'react'
import { LOOKS, type Look } from '../look'
import { SettingsProvider, useSettings } from '../SettingsContext'
import { Avatar, Button, Checkbox, Dialog, EditGroup, EditWindow, EmptyState, Field, Icon, IconButton, Input, Menu, PageHeader, PhotoGrid, Popover, SearchField, Segmented, Select, SidePanel, SkeletonList, Switch, Tag, Toast, Toolbar } from './index'
import { ICON_NAMES } from './Icon'
import type { ButtonVariant, ControlSize } from './Button'
import type { Tone } from './Tag'

const RATIOS = [1.5, 0.75, 1.33, 1, 1.78, 0.67, 1.5, 1.25, 0.8, 2.4]
/** A picture without a backend: a plain tone in the place of the photograph. */
const PHOTOS = RATIOS.map((ratio, i) => ({
  id: i + 1, ratio, label: `Fénykép ${i + 1}`,
  stand: <span className="w-full h-full flex items-center justify-center text-soft" style={{ background: `oklch(0.${55 + i} 0.05 ${i * 36})` }} />,
}))

export default function Gallery() {
  return <SettingsProvider><Pieces /></SettingsProvider>
}

function Pieces() {
  const { look, setLook } = useSettings()
  const [text, setText] = useState('Őrségi Fűzfa')
  const [on, setOn] = useState(true)
  const [view, setView] = useState('grid')
  const [filter, setFilter] = useState('all')
  const [dialog, setDialog] = useState(false)
  const [second, setSecond] = useState(false)
  const [editor, setEditor] = useState<'middle' | 'side' | false>(false)
  const [popover, setPopover] = useState(false)
  const [picked, setPicked] = useState(new Set([3]))
  const anchor = useRef<HTMLButtonElement>(null)
  return (
    <div className="min-h-screen bg-page text-ink">
      <div className="ui-page space-y-9">
        <PageHeader title="Közös elemek" meta="16 elem" onBack={() => {}} backLabel="Vissza" actions={<Button icon="share">Másodlagos</Button>}
          primary={<Button variant="primary" icon="plus">Fő művelet</Button>} />
        <Segmented<Look> label="Look" value={look} onChange={setLook} options={LOOKS.map(l => ({ value: l, label: l }))} />

        <Part name="Button">
          {(['md', 'sm'] as ControlSize[]).map(size => (
            <Row key={size}>
              {(['primary', 'secondary', 'quiet', 'danger'] as ButtonVariant[]).map(v => (
                <span key={v} className="flex gap-2 mr-4">
                  <Button size={size} variant={v} icon="plus">Hozzáadás</Button>
                  <Button size={size} variant={v} busy>Mentés…</Button>
                  <Button size={size} variant={v} disabled>Tiltott</Button>
                </span>
              ))}
              <Button size={size} active icon="filter">Bekapcsolva</Button>
            </Row>
          ))}
        </Part>
        <Part name="IconButton">
          <Row>
            {(['primary', 'secondary', 'quiet', 'danger'] as ButtonVariant[]).map(v => <IconButton key={v} variant={v} icon="edit" label={v} />)}
            <IconButton icon="lock" label="active" active /><IconButton icon="trash" label="disabled" disabled /><IconButton size="md" variant="secondary" icon="search" label="md" />
          </Row>
        </Part>
        <Part name="Field, Input, Select">
          <div className="grid grid-cols-4 gap-4">
            <Field label="Vezetéknév" hint="Ahogy az anyakönyvben áll">{ids => <Input {...ids} value={text} onChange={e => setText(e.target.value)} />}</Field>
            <Field label="Születési hely" optional="nem kötelező">{ids => <Input {...ids} placeholder="pl. Mesefalva" />}</Field>
            <Field label="Születési év" error="Az év nem lehet a jövőben.">{ids => <Input {...ids} defaultValue="2099" />}</Field>
            <Field label="Tiltott">{ids => <Input {...ids} disabled value="Nem írható" readOnly />}</Field>
            <Field label="Típus">{ids => <Select {...ids} size="md" className="w-full"><option>Levél</option><option>Anyakönyvi kivonat</option></Select>}</Field>
            <Field label="Tiltott lista">{ids => <Select {...ids} size="md" disabled className="w-full"><option>Levél</option></Select>}</Field>
          </div>
        </Part>
        <Part name="Toolbar: SearchField, Segmented, Select, Checkbox, Switch">
          <Toolbar label="Eszközök" end={<Segmented label="Nézet" value={view} onChange={setView} options={[{ value: 'grid', label: 'Rács', icon: 'grid' }, { value: 'list', label: 'Lista', icon: 'list' }]} />}>
            <SearchField label="Keresés…" value={text} onChange={setText} className="w-56" />
            <Segmented label="Szűrő" variant="plain" value={filter} onChange={setFilter} options={[
              { value: 'all', label: 'Mind', count: 1284 }, { value: 'faces', label: 'Van arc', count: 73 },
              { value: 'private', label: 'Privát', count: 2, icon: 'lock', withText: true, tone: 'warning' },
            ]} />
          </Toolbar>
          <Row>
            <Checkbox label="Jelölve" checked={on} onChange={() => setOn(o => !o)} /><Checkbox label="Részben" mixed checked={false} readOnly /><Checkbox label="Tiltott" disabled />
            <Switch label="Bekapcsolva" checked={on} onChange={setOn} /><Switch label="Kikapcsolva" checked={!on} onChange={v => setOn(!v)} /><Switch label="Tiltott" checked disabled onChange={() => {}} />
          </Row>
        </Part>
        <Part name="Tag, Avatar">
          <Row>
            {(['neutral', 'accent', 'success', 'warning', 'danger'] as Tone[]).map(t => <Tag key={t} tone={t}>{t}</Tag>)}
            <Tag icon="calendar">Ikonnal</Tag><Tag onClick={() => {}}>Kattintható</Tag><Tag onRemove={() => {}} removeLabel="Eltávolítás">Eltávolítható</Tag>
            <Avatar initials="ŐF" size={24} /><Avatar initials="ŐF" size={32} /><Avatar initials="ŐF" size={56} /><Avatar initials="?" faceId={-1} size={32} />
          </Row>
        </Part>
        <Part name="Menu, Popover, Dialog">
          <Row>
            <Menu label="Továbbiak" align="start" items={[
              { icon: 'download', label: 'Exportálás', hint: 'Képek és adatok egy ZIP-ben', onSelect: () => {} },
              { label: 'Asszisztens', shortcut: 'Ctrl J', onSelect: () => {} }, { label: 'Kijelölve', checked: true, onSelect: () => {} },
              { label: 'Tiltott', disabled: true, onSelect: () => {} }, 'separator', { icon: 'trash', label: 'Törlés', danger: true, onSelect: () => {} },
            ]} />
            <Menu iconOnly icon="settings" label="Ikonos menü" align="start" items={[{ label: 'Megnyitás', onSelect: () => setDialog(true) }]} />
            <Button ref={anchor} onClick={() => setPopover(p => !p)}>Popover</Button>
            {popover && <Popover anchor={anchor} align="start" label="Popover" onClose={() => setPopover(false)} className="w-56 p-3 text-sm">Egy rövid magyarázat.</Popover>}
            <Button onClick={() => setDialog(true)}>Dialog</Button>
            <Button onClick={() => setEditor('middle')}>EditWindow</Button>
            <Button onClick={() => setEditor('side')}>EditWindow side</Button>
            {editor && (
              <EditWindow side={editor === 'side'} title="Esemény szerkesztése" dirty busy={false} error="Nem sikerült menteni." onSave={() => setEditor(false)} onDelete={() => setEditor(false)} deleteQuestion="Törlöd?" onClose={() => setEditor(false)}
                aside={<EditGroup title="Fotók" action={<Button size="md" icon="plus">Hozzáadás</Button>}><p className="text-sm text-soft">Ami a mezők mellett áll.</p></EditGroup>}>
                <EditGroup title="Mi történt?"><Field label="Cím">{ids => <Input {...ids} defaultValue="Szüret" />}</Field></EditGroup>
              </EditWindow>
            )}
          </Row>
        </Part>
        <Part name="Toast">
          <div className="space-y-2 *:w-fit">
            <Toast busy action={<IconButton icon="close" label="Mégse" />}>ZIP készítése…</Toast>
            <Toast tone="success" onDismiss={() => {}}>A kép az eseményhez került.</Toast>
            <Toast tone="danger" action={<Button variant="quiet">Újra</Button>}>Az exportálás nem sikerült: betelt a lemez.</Toast>
          </div>
        </Part>
        <Part name="PhotoGrid">
          <PhotoGrid label="Képek" photos={PHOTOS} selected={picked} onOpen={i => setPicked(new Set([PHOTOS[i].id]))} caption={look === 'album' ? p => p.label : undefined} />
        </Part>
        <Part name="Skeleton">
          <div className="grid grid-cols-2 gap-8"><SkeletonList label="Betöltés" shape="rows" count={3} /><SkeletonList label="Betöltés" shape="cards" count={2} /></div>
          <SkeletonList label="Betöltés" shape="photos" count={5} />
        </Part>
        <Part name="EmptyState, SidePanel">
          <div className="flex h-80 border border-line">
            <EmptyState icon="photo" title="Még nincs kép" hint="Adj meg egy mappát, és az app beolvassa a képeit." action={<Button variant="primary" size="md">Beolvasás</Button>} className="flex-1" />
            <SidePanel title="Őrségi Fűzfa Ágoston Ábrahám" subtitle="1901–1987, Mesefalva" onClose={() => {}} footer={<Button icon="tree">A fában</Button>}><p className="text-sm">Részletek a lista mellett.</p></SidePanel>
          </div>
        </Part>
        <Part name="Icon"><Row>{ICON_NAMES.map(n => <span key={n} title={n}><Icon name={n} className="w-5 h-5" /></span>)}</Row></Part>
      </div>
      {dialog && (
        <Dialog title="Új személy" description="A név és egy évszám elég a kezdéshez." onClose={() => setDialog(false)}
          footer={<><Button size="md" onClick={() => setDialog(false)}>Mégse</Button><Button size="md" variant="primary" onClick={() => setSecond(true)}>Személy létrehozása</Button></>}>
          <Field label="Vezetéknév">{ids => <Input {...ids} data-autofocus />}</Field>
        </Dialog>
      )}
      {second && <Dialog size="sm" title="Második ablak" onClose={() => setSecond(false)}><p className="text-sm">Az Esc csak ezt zárja be.</p></Dialog>}
    </div>
  )
}

function Part({ name, children }: { name: string; children: ReactNode }) {
  return <section className="space-y-3"><h2 className="text-sm font-semibold text-soft">{name}</h2>{children}</section>
}
function Row({ children }: { children: ReactNode }) { return <div className="flex flex-wrap items-center gap-2">{children}</div> }
