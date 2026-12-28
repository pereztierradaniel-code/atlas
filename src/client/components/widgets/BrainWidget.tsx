// Ventana «Cerebro»: la araña sobre el grafo de la bóveda. Clic en un nodo abre la nota en el Cerebro.

import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowRight, Network } from 'lucide-react';
import '../../styles/brain.css';
import { brainConfig } from '@shared/logic/widgetConfig';
import { BrainGraph } from '../../pages/brain/BrainGraph';
import { topFolder } from '../../pages/brain/graph';
import { noteUrl } from '../../pages/brain/NoteStudio';
import { useBrainData } from '../../pages/brain/useBrainData';
import { Card, EmptyState, ErrorState, LoadingBlock } from '../ui';
import type { WidgetProps } from './types';

export function BrainWidget({ className, config }: WidgetProps) {
  const { folder } = brainConfig(config);
  const navigate = useNavigate();
  const { graph, notes, canonical, visited, latest, historyReady } = useBrainData();
  const [goal, setGoal] = useState<string | null>(null);

  // La araña va a lo último que lee o escribe Claude.
  useEffect(() => {
    if (latest) setGoal(canonical.get(latest.path.toLowerCase()) ?? latest.path);
  }, [latest, canonical]);

  const body = graph.isPending ? (
    <LoadingBlock lines={4} />
  ) : graph.isError ? (
    <ErrorState error={graph.error} onRetry={() => graph.refetch()} />
  ) : !notes.length ? (
    <EmptyState title="El cerebro está vacío">No hay notas .md en la carpeta configurada (VAULT_PATH).</EmptyState>
  ) : (
    <div className="brain brain-widget">
      <div className="brain-graph">
        <BrainGraph
          notes={notes}
          target={goal}
          selected={null}
          visited={visited}
          historyReady={historyReady}
          focusFolder={folder === null ? null : topFolder(folder)}
          onSelect={(path) => navigate(noteUrl(path))}
          activity={latest}
          compact
        />
      </div>
    </div>
  );

  return (
    <Card
      className={`${className} widget-fill`}
      title="Cerebro"
      subtitle={folder ? `Carpeta: ${folder}` : `${notes.length || '—'} notas`}
      icon={<Network size={18} />}
      tone="violet"
      actions={
        <Link to="/cerebro" className="btn" data-variant="ghost" data-size="sm">
          Abrir <ArrowRight size={14} aria-hidden />
        </Link>
      }
    >
      {body}
    </Card>
  );
}
