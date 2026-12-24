import { foldForMatch } from '@/lib/fold';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Phone, Mail, MapPin, Globe, Cake, StickyNote, Building2, Pencil, Plus, Trash2, Save, X, Search,
} from 'lucide-react';
import { CopyCheck } from '@/components/ui/copy-check';
import { api, API_BASE, apiErrorCode, apiErrorMessage } from '@/api/client';
import { toast } from '@/lib/toast';
import { fileRawUrl } from '@/lib/file-url';
import { colorFor, initials } from '@/lib/helpers';
import { decodeTextBytes } from '@/lib/text-detect';
import { parseVCards, serializeVCards, applyEdits, type ParsedVCard, type VPhone, type VEmail } from '@/lib/vcard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { t, useT } from '@/lib/i18n';

interface Props {
  file: { id: string; name: string; mime_type: string };
  workspaceId: string;
  /** The older version on show; absent while it is the current one. */
  version?: number;
  /** The number of the current version, as far as the viewer knows it. */
  currentVersion?: number | null;
  /** Asks the viewer to look at the file and its versions again. */
  onSaved: () => void;
}

const PHONE_TYPES = ['mobile', 'home', 'work', 'main', 'fax', 'other'];
const EMAIL_TYPES = ['home', 'work', 'other'];

// We write UTF-8. A file in another encoding is shown as well as we can read it,
// but saving it would damage every name in it, so it cannot be edited.
function readContacts(buf: ArrayBuffer): { cards: ParsedVCard[]; editable: boolean } {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch {
    return { cards: parseVCards(decodeTextBytes(buf)), editable: false };
  }
  return { cards: parseVCards(text), editable: true };
}

export function VCardView({ file, workspaceId, version, currentVersion = null, onSaved }: Props) {
  const tr = useT();
  const [cards, setCards] = useState<ParsedVCard[] | null>(null);
  const [editable, setEditable] = useState(false);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [selected, setSelected] = useState(0);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  // The version `cards` was read from or last saved as, 0 when not known. A save
  // names it, and is refused when somebody else has made a newer one since.
  const held = useRef<{ fileId: string; version: number } | null>(null);
  // A save was refused that way: closing the editor brings in the newer version.
  const outdated = useRef(false);
  const [readAgain, setReadAgain] = useState(0);
  // The editor that is open, 0 for none. Each one that opens gets its own number,
  // so the end of a save closes the editor it came from and no later one.
  const openEditor = useRef(0);
  const editors = useRef(0);

  useEffect(() => {
    // Our own save is on show already.
    if (version === undefined && held.current?.fileId === file.id && (currentVersion ?? 0) <= held.current.version) return;
    // A newer version than the one being edited: what was typed stays, and
    // closing the editor brings the newer one in.
    if (version === undefined && held.current?.fileId === file.id && openEditor.current) { outdated.current = true; return; }
    held.current = null;
    outdated.current = false;
    openEditor.current = 0;
    setState('loading'); setEditing(false); setSelected(0);
    let cancelled = false;
    // no-cache: /raw may be cached, and an edit must start from the current contents.
    fetch(fileRawUrl({ fileId: file.id, version }), { credentials: 'include', cache: 'no-cache' })
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
      .then((buf) => {
        if (cancelled) return;
        const read = readContacts(buf);
        if (version === undefined) held.current = { fileId: file.id, version: currentVersion ?? 0 };
        setCards(read.cards);
        setEditable(read.editable);
        setState(read.cards.length ? 'ok' : 'error');
      })
      .catch(() => { if (!cancelled) setState('error'); });
    return () => { cancelled = true; };
  }, [file.id, version, currentVersion, readAgain]);

  const filtered = useMemo(() => {
    if (!cards) return [];
    const q = foldForMatch(query.trim());
    if (!q) return cards.map((c, i) => ({ c, i }));
    return cards.map((c, i) => ({ c, i })).filter(({ c }) =>
      foldForMatch(c.fullName).includes(q) ||
      c.emails.some((e) => foldForMatch(e.value).includes(q)) ||
      c.phones.some((p) => foldForMatch(p.value).includes(q)) ||
      foldForMatch(c.org ?? '').includes(q));
  }, [cards, query]);

  if (state === 'loading') {
    return <div className="text-sm text-muted-foreground">{tr('common.status.loadingContact')}</div>;
  }
  if (state === 'error' || !cards) {
    return (
      <div className="bg-background border rounded-xl p-10 text-center min-w-70">
        <p className="text-4xl font-bold text-muted-foreground/30 tracking-wider mb-3">{tr('common.label.vcf')}</p>
        <p className="text-sm text-muted-foreground break-all">{file.name}</p>
        <p className="text-xs text-muted-foreground mt-2">{tr('common.error.thisContactFileCouldnTBeRead')}</p>
      </div>
    );
  }

  const card = cards[selected];
  const multi = cards.length > 1;

  const edit = () => {
    openEditor.current = ++editors.current;
    setEditing(true);
  };

  const closeEditor = () => {
    openEditor.current = 0;
    setEditing(false);
    if (!outdated.current) return;
    setReadAgain((n) => n + 1);
    onSaved();
  };

  // What was typed stays in the editor, to be copied or typed again.
  const refuseOutdated = () => {
    outdated.current = true;
    toast.error(t('common.error.saveFailed'), t('editor.description.thisFileChangedSinceYouOpenedIt'));
  };

  const save = async (edits: { fullName: string; phones: VPhone[]; emails: VEmail[] }) => {
    const editor = openEditor.current;
    const edited = applyEdits(card, edits);
    const nextCards = cards.map((c, i) => (i === selected ? edited : c));
    const text = serializeVCards(nextCards);
    const blob = new Blob([text], { type: 'text/vcard' });
    let init: { ok: boolean; session_id?: string; error?: string };
    try {
      init = await api('/api/upload/init', {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: workspaceId,
          file_id: file.id,
          file_name: file.name,
          file_size: blob.size,
          mime_type: 'text/vcard',
          expected_version: held.current?.version || undefined,
        }),
      });
    } catch (err) {
      if (apiErrorCode(err) !== 'version_conflict') throw err;
      refuseOutdated();
      return;
    }
    if (!init.ok || !init.session_id) { toast.error(t('common.error.saveFailed'), init.error ?? t('common.error.couldNotStartUpload')); return; }
    const put = await fetch(`${API_BASE}/api/upload/${init.session_id}`, {
      method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'text/vcard' }, body: blob,
    });
    const putData = await put.json() as { ok: boolean; error?: string; file?: { version?: number } };
    if (putData.error === 'version_conflict') { refuseOutdated(); return; }
    if (!put.ok || !putData.ok) { toast.error(t('common.error.saveFailed'), putData.error ?? t('common.error.failedToSave')); return; }
    toast.success(t('common.feedback.saved'), t('common.feedback.contactSavedAsNewVersion'));
    held.current = { fileId: file.id, version: putData.file?.version ?? 0 };
    setCards(nextCards);
    if (openEditor.current === editor) closeEditor();
    onSaved();
  };

  return (
    <div className="w-full h-full flex gap-4 self-stretch min-h-0">
      {multi && (
        <div className="w-60 shrink-0 border rounded-xl bg-background flex flex-col overflow-hidden">
          <div className="p-2 border-b">
            <div className="relative">
              <Search className="size-3.5 absolute inset-s-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('common.placeholder.searchContacts')} className="h-8 ps-8 text-xs" />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-1.5">
            {filtered.map(({ c, i }) => (
              <button
                key={i}
                onClick={() => { setSelected(i); closeEditor(); }}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-start transition-colors ${i === selected ? 'bg-muted' : 'hover:bg-muted/50'}`}
              >
                <Avatar card={c} px={28} />
                <span className="text-xs font-medium truncate">{c.fullName || tr('common.action.noName')}</span>
              </button>
            ))}
            {filtered.length === 0 && <p className="text-xs text-muted-foreground text-center py-4">{tr('common.empty.noMatches')}</p>}
          </div>
        </div>
      )}

      <div className="flex-1 min-w-0 overflow-y-auto">
        <div className="max-w-md mx-auto">
          {editing
            ? <ContactEditor key={selected} card={card} onCancel={closeEditor} onSave={save} />
            : <ContactCard card={card} onEdit={editable && version === undefined ? edit : undefined} />}
        </div>
      </div>
    </div>
  );
}

// ── Avatar ─────────────────────────────────────────────────
// Size is inline (not a Tailwind `size-N` class) because Tailwind can't generate
// classes from a template literal.
function Avatar({ card, px }: { card: ParsedVCard; px: number }) {
  const box = { width: px, height: px };
  if (card.photo) return <img src={card.photo.dataUrl} alt="" style={box} className="rounded-full shrink-0 object-cover" />;
  const color = colorFor(card.fullName || 'contact');
  return (
    <div className="rounded-full shrink-0 flex items-center justify-center font-semibold text-white" style={{ ...box, background: color, fontSize: px * 0.4 }}>
      {initials(card.fullName)}
    </div>
  );
}

// ── Read-only card ─────────────────────────────────────────
// No `onEdit`: an older version, or a file we could not write back unharmed.
function ContactCard({ card, onEdit }: { card: ParsedVCard; onEdit?: () => void }) {
  const tr = useT();
  return (
    <div className="border rounded-2xl bg-background overflow-hidden">
      <div className="flex flex-col items-center text-center gap-2 p-6 pb-5 bg-muted/30 relative">
        {onEdit && (
          <button onClick={onEdit} className="absolute top-3 inset-e-3 h-8 px-2.5 rounded-md border bg-background flex items-center gap-1.5 text-xs font-medium hover:bg-muted">
            <Pencil className="size-3 text-muted-foreground" /> {tr('common.edit')}
          </button>
        )}
        <Avatar card={card} px={80} />
        <div>
          <h2 className="text-lg font-semibold">{card.fullName || tr('common.heading.noName')}</h2>
          {(card.title || card.org) && (
            <p className="text-sm text-muted-foreground">
              {[card.title, card.org].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      </div>

      <div className="p-4 space-y-1">
        {card.phones.map((p, i) => (
          <FieldRow key={`p${i}`} icon={<Phone className="size-4" />} type={p.type} value={p.value} href={`tel:${p.value.replace(/\s/g, '')}`} />
        ))}
        {card.emails.map((e, i) => (
          <FieldRow key={`e${i}`} icon={<Mail className="size-4" />} type={e.type} value={e.value} href={`mailto:${e.value}`} />
        ))}
        {card.addresses.map((a, i) => (
          <FieldRow key={`a${i}`} icon={<MapPin className="size-4" />} type={a.type} value={a.value} href={`https://maps.google.com/?q=${encodeURIComponent(a.value)}`} />
        ))}
        {card.urls.map((u, i) => (
          <FieldRow key={`u${i}`} icon={<Globe className="size-4" />} type="url" value={u} href={/^https?:\/\//.test(u) ? u : `https://${u}`} external />
        ))}
        {card.org && !card.title && (
          <FieldRow icon={<Building2 className="size-4" />} type="organization" value={card.org} />
        )}
        {card.birthday && (
          <FieldRow icon={<Cake className="size-4" />} type="birthday" value={card.birthday} />
        )}
        {card.note && (
          <div className="flex gap-3 px-2 py-2.5">
            <StickyNote className="size-4 text-muted-foreground shrink-0 mt-0.5" />
            <p className="text-sm whitespace-pre-wrap break-words">{card.note}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function FieldRow({ icon, type, value, href, external }: { icon: React.ReactNode; type: string; value: string; href?: string; external?: boolean }) {
  const tr = useT();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }).catch(() => {});
  };
  return (
    <div className="group flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-muted/50">
      <span className="text-muted-foreground shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-muted-foreground capitalize leading-none mb-0.5">{type}</p>
        {href
          ? <a href={href} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})} className="text-sm text-primary-text hover:underline break-all">{value}</a>
          : <p className="text-sm break-all">{value}</p>}
      </div>
      <button onClick={copy} title={tr('common.copy')} aria-label={tr('common.copy')} className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity size-7 rounded-md flex items-center justify-center hover:bg-muted shrink-0">
        <CopyCheck copied={copied} className="size-3.5 text-muted-foreground" checkClassName="text-(--brand-text)" />
      </button>
    </div>
  );
}

// ── Editor (basics: name, phones, emails) ──────────────────
function ContactEditor({ card, onCancel, onSave }: {
  card: ParsedVCard;
  onCancel: () => void;
  onSave: (edits: { fullName: string; phones: VPhone[]; emails: VEmail[] }) => Promise<void>;
}) {
  const tr = useT();
  const [fullName, setFullName] = useState(card.fullName);
  const [phones, setPhones] = useState<VPhone[]>(card.phones.length ? card.phones : [{ type: 'mobile', value: '' }]);
  const [emails, setEmails] = useState<VEmail[]>(card.emails.length ? card.emails : [{ type: 'home', value: '' }]);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    try {
      await onSave({ fullName, phones, emails });
    } catch (err) {
      toast.error(tr('common.error.saveFailed'), apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="border rounded-2xl bg-background p-5 space-y-5">
      <div>
        <label className="text-xs font-medium text-muted-foreground">{tr('common.label.name.person')}</label>
        <Input value={fullName} onChange={(e) => setFullName(e.target.value)} className="mt-1" placeholder={tr('common.placeholder.fullName')} />
      </div>

      <EditList
        label={tr('common.label.phone')}
        icon={<Phone className="size-3.5" />}
        rows={phones}
        types={PHONE_TYPES}
        placeholder={tr('common.placeholder.phoneNumber')}
        onChange={setPhones}
        emptyRow={{ type: 'mobile', value: '' }}
      />
      <EditList
        label={tr('common.label.email')}
        icon={<Mail className="size-3.5" />}
        rows={emails}
        types={EMAIL_TYPES}
        placeholder={tr('common.placeholder.emailExampleCom')}
        onChange={setEmails}
        emptyRow={{ type: 'home', value: '' }}
      />

      <p className="text-[11px] text-muted-foreground">{tr('common.description.otherFieldsAddressOrganizationNotesPhotoArePreservedUnchanged')}</p>

      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" size="sm" onClick={onCancel} disabled={saving}><X className="size-3.5 me-1.5" /> {tr('common.cancel')}</Button>
        <Button size="sm" onClick={submit} disabled={saving}><Save className="size-3.5 me-1.5" /> {saving ? tr('common.status.saving') : tr('common.save')}</Button>
      </div>
    </div>
  );
}

function EditList({ label, icon, rows, types, placeholder, onChange, emptyRow }: {
  label: string;
  icon: React.ReactNode;
  rows: { type: string; value: string }[];
  types: string[];
  placeholder: string;
  onChange: (rows: { type: string; value: string }[]) => void;
  emptyRow: { type: string; value: string };
}) {
  const tr = useT();
  const set = (i: number, patch: Partial<{ type: string; value: string }>) =>
    onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  return (
    <div>
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">{icon} {label}</div>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <select
              value={types.includes(r.type) ? r.type : 'other'}
              onChange={(e) => set(i, { type: e.target.value })}
              className="h-9 rounded-md border bg-background px-2 text-xs shrink-0"
            >
              {types.map((t) => <option key={t} value={t} className="capitalize">{t}</option>)}
            </select>
            <Input value={r.value} onChange={(e) => set(i, { value: e.target.value })} placeholder={placeholder} className="flex-1" />
            <button onClick={() => onChange(rows.filter((_, idx) => idx !== i))} title={tr('common.remove')} className="size-9 rounded-md flex items-center justify-center hover:bg-muted text-muted-foreground shrink-0">
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        <button onClick={() => onChange([...rows, { ...emptyRow }])} className="flex items-center gap-1.5 text-xs text-primary-text hover:underline">
          <Plus className="size-3.5" /> {tr('common.action.addLabeltolowercase', { labelToLowerCase: label.toLowerCase() })}
        </button>
      </div>
    </div>
  );
}
