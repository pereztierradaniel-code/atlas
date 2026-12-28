import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Archive, ExternalLink, Sparkles, Star } from 'lucide-react';
import type { Email, EmailDraft } from '@shared/types';
import { api } from '../lib/api';
import { useInvalidate, useList, useMeta } from '../lib/data';
import { usePrefs } from '../lib/prefs';
import { Badge, Button, DemoBadge, Modal, PriorityBadge, SourceBadge, TextareaField } from './ui';
import { useToast } from './Toast';

export function useEmailActions() {
  const invalidate = useInvalidate();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Pick<Email, 'starred' | 'archived' | 'read' | 'needsReply'>> }) =>
      api.patch<Email>(`/emails/${id}`, patch),
    onSuccess: () => invalidate('emails'),
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
}

export function EmailDialog({ email, onClose }: { email: Email | null; onClose: () => void }) {
  const prefs = usePrefs();
  const meta = useMeta();
  const toast = useToast();
  const invalidate = useInvalidate();
  const actions = useEmailActions();
  const drafts = useList('drafts', { emailId: email?.id }, { enabled: Boolean(email) });
  const draft = drafts.data?.[0] ?? null;
  const [body, setBody] = useState('');

  useEffect(() => {
    setBody(draft?.body ?? '');
  }, [draft?.id, draft?.body]);

  useEffect(() => {
    if (email && !email.read) actions.mutate({ id: email.id, patch: { read: true } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email?.id]);

  const saveDraft = useMutation({
    mutationFn: () => api.put<EmailDraft>(`/emails/${email!.id}/draft`, { body }),
    onSuccess: () => {
      invalidate('drafts');
      toast.show('Borrador guardado. No se ha enviado nada.', 'success');
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const aiDraft = useMutation({
    mutationFn: () => api.post<EmailDraft>(`/emails/${email!.id}/ai-draft`),
    onSuccess: (d) => {
      setBody(d.body);
      invalidate('drafts');
    },
    onError: (e: Error) => toast.show(e.message, 'error'),
  });
  const aiSummary = useMutation({
    mutationFn: () => api.post<Email>(`/emails/${email!.id}/ai-summary`),
    onSuccess: () => invalidate('emails'),
    onError: (e: Error) => toast.show(e.message, 'error'),
  });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      toast.show('Borrador copiado al portapapeles', 'success');
    } catch {
      toast.show('No se pudo copiar', 'error');
    }
  };

  return (
    <Modal
      open={Boolean(email)}
      onClose={onClose}
      wide
      title={
        <span className="row-wrap">
          {email?.subject} <DemoBadge show={email?.isDemo} />
        </span>
      }
      footer={
        email && (
          <>
            {email.url && (
              <a className="btn" href={email.url} target="_blank" rel="noopener noreferrer" style={{ marginRight: 'auto' }}>
                <ExternalLink size={16} aria-hidden /> Abrir en Gmail
              </a>
            )}
            <Button onClick={() => actions.mutate({ id: email.id, patch: { starred: !email.starred } })} aria-pressed={email.starred}>
              <Star size={16} fill={email.starred ? 'var(--orange)' : 'none'} color={email.starred ? 'var(--orange)' : 'currentColor'} aria-hidden />
              {email.starred ? 'Quitar marca' : 'Marcar'}
            </Button>
            <Button
              onClick={() => {
                actions.mutate({ id: email.id, patch: { archived: !email.archived } });
                onClose();
              }}
            >
              <Archive size={16} aria-hidden /> {email.archived ? 'Desarchivar' : 'Archivar'}
            </Button>
            <Button onClick={() => actions.mutate({ id: email.id, patch: { needsReply: !email.needsReply } })}>
              {email.needsReply ? 'No necesita respuesta' : 'Necesita respuesta'}
            </Button>
          </>
        )
      }
    >
      {email && (
        <>
          <div className="row-wrap small">
            <strong>{email.fromName}</strong>
            {email.fromName !== email.fromAddress && <span className="muted">&lt;{email.fromAddress}&gt;</span>}
            <span className="faint">
              · {prefs.dateShort(prefs.dateOf(email.receivedAt))} {prefs.time(email.receivedAt)}
            </span>
            <PriorityBadge priority={email.priority} />
            <SourceBadge source={email.source} />
            {email.needsReply && <Badge tone="violet">Pendiente de respuesta</Badge>}
          </div>
          <div className="card" style={{ padding: 16, background: 'var(--bg-1)' }}>
            <p className="small">{email.snippet}</p>
          </div>
          <div className="stack" style={{ gap: 6 }}>
            <div className="spread">
              <h3 className="small muted">Resumen</h3>
              <Button size="sm" variant="ghost" onClick={() => aiSummary.mutate()} loading={aiSummary.isPending} disabled={!meta.data?.aiEnabled} title={meta.data?.aiEnabled ? undefined : 'Configura un proveedor de IA para generar resúmenes'}>
                <Sparkles size={14} aria-hidden /> Resumir con IA
              </Button>
            </div>
            <p className="small">{email.summary ?? <span className="faint">Sin resumen. {meta.data?.aiEnabled ? '' : 'La generación automática requiere un proveedor de IA.'}</span>}</p>
          </div>
          {(email.needsReply || draft) && (
            <div className="stack" style={{ gap: 8 }}>
              <div className="spread">
                <h3 className="small muted">
                  Borrador de respuesta {draft && <Badge>{draft.generatedBy === 'ai' ? 'Generado por IA' : draft.generatedBy === 'demo' ? 'Ejemplo' : 'Escrito por ti'}</Badge>}
                </h3>
                <Button size="sm" variant="ghost" onClick={() => aiDraft.mutate()} loading={aiDraft.isPending} disabled={!meta.data?.aiEnabled} title={meta.data?.aiEnabled ? undefined : 'Configura un proveedor de IA para sugerir borradores'}>
                  <Sparkles size={14} aria-hidden /> Sugerir con IA
                </Button>
              </div>
              <TextareaField label="Texto del borrador (revisable)" value={body} onChange={(e) => setBody(e.target.value)} rows={7} hint="Nunca se envía automáticamente. Cópialo y respóndelo desde Gmail." />
              <div className="row-wrap">
                <Button variant="primary" size="sm" onClick={() => saveDraft.mutate()} loading={saveDraft.isPending} disabled={!body.trim()}>
                  Guardar borrador
                </Button>
                <Button size="sm" onClick={copy} disabled={!body.trim()}>
                  Copiar
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
