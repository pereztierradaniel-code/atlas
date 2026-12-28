// Ventana «God eye»: God's Eye View incrustado en una vista rápida (config.view). Solo en el PC.

import { Link } from 'react-router';
import { ArrowRight, Globe } from 'lucide-react';
import { godEyeConfig } from '@shared/logic/widgetConfig';
import { GODEYE_VIEWS, GodEyeFrame, GodEyePcOnly, isThisPc } from '../../pages/GodEye';
import { Card } from '../ui';
import type { WidgetProps } from './types';

export function GodEyeWidget({ className, config }: WidgetProps) {
  const { view } = godEyeConfig(config);
  return (
    <Card
      className={`${className} widget-fill`}
      title="God eye"
      subtitle={GODEYE_VIEWS[view].label}
      icon={<Globe size={18} />}
      tone="cyan"
      actions={
        <Link to="/godeye" className="btn" data-variant="ghost" data-size="sm">
          Abrir <ArrowRight size={14} aria-hidden />
        </Link>
      }
    >
      {isThisPc() ? <GodEyeFrame compact view={view} /> : <GodEyePcOnly />}
    </Card>
  );
}
