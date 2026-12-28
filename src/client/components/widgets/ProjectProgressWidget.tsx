// Ventana «Progreso de proyecto»: config.projectId (vacío = proyecto activo).

import { Link } from 'react-router';
import { FolderKanban } from 'lucide-react';
import { projectProgressConfig } from '@shared/logic/widgetConfig';
import { useProjectProgress } from '../../lib/derived';
import { usePrefs } from '../../lib/prefs';
import { Card, DemoBadge, EmptyState, ProgressBar, QueryState } from '../ui';
import type { WidgetProps } from './types';

export function ProjectProgressWidget({ className, config }: WidgetProps) {
  const { projectId } = projectProgressConfig(config);
  const { data, queries } = useProjectProgress(projectId);
  const prefs = usePrefs();
  return (
    <Card
      className={className}
      title={data?.project?.name ?? 'Progreso del proyecto'}
      subtitle={projectId ? 'Proyecto elegido' : 'Proyecto activo'}
      icon={<FolderKanban size={18} />}
      tone="violet"
      actions={<DemoBadge show={data?.project?.isDemo} />}
    >
      <QueryState queries={queries}>
        {() =>
          data!.project ? (
            <div className="stack" style={{ gap: 12 }}>
              <div className="spread">
                <span className="hero-number">{prefs.pct(data!.progress)}</span>
                <span className="xsmall muted">
                  {data!.done}/{data!.total} tareas
                </span>
              </div>
              <ProgressBar value={data!.progress} tone="violet" label={`Progreso de ${data!.project.name}`} />
              {data!.progress === null && <p className="xsmall faint">Este proyecto aún no tiene tareas con peso.</p>}
              <Link to="/organizacion/proyectos" className="small">
                Ver proyecto
              </Link>
            </div>
          ) : data!.missing ? (
            <EmptyState title="Proyecto no encontrado">
              El proyecto elegido ya no existe. Elige otro en la configuración de la ventana.
            </EmptyState>
          ) : (
            <EmptyState title="Sin proyecto activo">
              <Link to="/organizacion/proyectos">Crea un proyecto</Link>
            </EmptyState>
          )
        }
      </QueryState>
    </Card>
  );
}
