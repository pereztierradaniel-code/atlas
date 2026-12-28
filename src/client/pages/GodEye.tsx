// God eye: God's Eye View (http://localhost:4173, modo ?embed=1) incrustado.
// Solo en el PC: desde otro equipo (p. ej. el movil por Tailscale) localhost no es este PC.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GodEyeViewKey } from '@shared/logic/widgetConfig';
import { useQuery } from '@tanstack/react-query';
import { CarFront, Cctv, Earth, Globe, MapPin, MonitorSmartphone, PanelsTopLeft, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { Button, Card, EmptyState, LoadingBlock } from '../components/ui';

const GEV_ORIGIN = 'http://localhost:4173';
const GEV_URL = `${GEV_ORIGIN}/?embed=1`;

// Ubicaciones (camara cenital). Una vista de God's Eye View deja activas solo las capas que nombra.
const PLACES = {
  monforte: { lat: 42.5216, lon: -7.5143, altitude_m: 4000, heading_deg: 0, pitch_deg: -90 },
  // Mas cerca y en angulo: TomTom solo colorea el trafico por debajo de unos 8 km de altura.
  monforteTrafico: { lat: 42.515, lon: -7.5143, altitude_m: 2500, heading_deg: 0, pitch_deg: -55 },
  tierra: { lat: 40.4, lon: -3.7, altitude_m: 20_000_000, heading_deg: 0, pitch_deg: -90 },
} as const;
// Todas las camaras de la app: CCTV publicas y lectores de matriculas.
const CAMERA_LAYERS = ['cctv', 'alpr-cameras'];

export const isThisPc = () => ['localhost', '127.0.0.1'].includes(window.location.hostname);

/** Vistas rápidas (las mismas que los botones de la página), para abrir God's Eye View ya colocado. */
export const GODEYE_VIEWS: Record<GodEyeViewKey, { label: string; camera: (typeof PLACES)[keyof typeof PLACES]; layers: string[] }> = {
  monforte: { label: 'Monforte de Lemos', camera: PLACES.monforte, layers: [] },
  camaras: { label: 'Todas las cámaras', camera: PLACES.monforte, layers: CAMERA_LAYERS },
  trafico: { label: 'Monforte · tráfico real', camera: PLACES.monforteTrafico, layers: ['traffic'] },
  tierra: { label: 'Tierra completa', camera: PLACES.tierra, layers: [] },
};

/** Aviso para cuando Personal OS se abre desde otro equipo: localhost no es este PC. */
export function GodEyePcOnly() {
  return (
    <EmptyState title="Solo disponible en el PC" icon={<MonitorSmartphone size={22} aria-hidden />}>
      God's Eye View se ejecuta en el ordenador. Abre Personal OS en el PC (http://localhost:4310) para ver este apartado.
    </EmptyState>
  );
}

export function GodEyePage() {
  if (!isThisPc()) {
    return (
      <Card>
        <GodEyePcOnly />
      </Card>
    );
  }
  return <GodEyeFrame />;
}

/**
 * Marco de God's Eye View con su estado (arrancada o no). `compact` quita los botones y las capas
 * (para una ventana del Inicio) y `view` abre una vista rápida en cuanto la app está lista.
 */
export function GodEyeFrame({ view, compact = false }: { view?: GodEyeViewKey; compact?: boolean } = {}) {
  const status = useQuery({
    queryKey: ['godeye-status'],
    queryFn: () => api.get<{ running: boolean; realTraffic?: boolean; trafficIssue?: string | null }>('/godeye/status'),
    refetchInterval: (q) => (q.state.data?.running ? 30000 : 5000),
  });

  const box = (node: ReactNode) => (compact ? node : <Card>{node}</Card>);

  if (status.isPending) return <LoadingBlock lines={compact ? 3 : 6} />;

  if (!status.data?.running) {
    return box(
        <EmptyState
          title="God's Eye View no está en marcha"
          icon={<Globe size={22} aria-hidden />}
          action={
            <Button size="sm" onClick={() => status.refetch()} loading={status.isFetching}>
              <RefreshCw size={14} aria-hidden /> Reintentar
            </Button>
          }
        >
          Arranca con Personal OS. Para lanzarla a mano, ejecuta <code>Iniciar-GodsEyeView.cmd</code> en{' '}
          <code>C:\Users\usuario\Documents\gods-eye-view</code> (o <code>npm run dev</code> en esa carpeta). Su registro está en <code>gev-server.log</code>.
        </EmptyState>,
    );
  }

  return <GodEyeControls realTraffic={status.data.realTraffic === true} trafficIssue={status.data.trafficIssue ?? null} view={view} compact={compact} />;
}

// Capa tal como la muestra el panel «capas de datos» de God's Eye View (mensaje gev:layer-state).
interface GevLayer {
  id: string;
  name: string;
  icon: string;
  group: string;
  enabled: boolean;
  /** Encendiendose o apagandose: aun no hay estado definitivo. */
  busy?: boolean;
}

const isGevLayer = (v: unknown): v is GevLayer => {
  const l = v as GevLayer;
  return Boolean(l) && typeof l.id === 'string' && typeof l.name === 'string' && typeof l.group === 'string' && typeof l.enabled === 'boolean';
};

// Los botones hablan con God's Eye View por mensajes (gev:view, gev:layers, gev:ui), sin recargar el marco.
// Tras gev:ready se pide gev:watch-layers y la app responde con gev:layer-state cada vez que cambia una capa.
const TRAFFIC_ISSUES: Record<string, string> = {
  'sin-clave': 'falta la clave de TomTom (TOMTOM_API_KEY en el .env de gods-eye-view)',
  'clave-rechazada': "TomTom rechaza la clave de TOMTOM_API_KEY; copia la API key (32 letras y números, sin guiones) y reinicia God's Eye View",
  'sin-cupo': 'se ha agotado el cupo de TomTom de hoy',
};

function GodEyeControls({ realTraffic, trafficIssue, view, compact }: { realTraffic: boolean; trafficIssue: string | null; view?: GodEyeViewKey; compact?: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [ui, setUi] = useState(false);
  const [layers, setLayers] = useState<GevLayer[]>([]);

  const post = (message: object) => frame.current?.contentWindow?.postMessage(message, GEV_ORIGIN);
  // La vista rápida inicial se lee desde el manejador de mensajes, que se registra una sola vez.
  const initialView = useRef(view);
  initialView.current = view;
  const setLayerState = (changes: { layerId: string; enabled: boolean }[]) => {
    post({ type: 'gev:layers', layers: changes });
    // Se marca al momento; God's Eye View confirma el estado real con gev:layer-state.
    const wanted = new Map(changes.map((c) => [c.layerId, c.enabled]));
    setLayers((all) => all.map((l) => (wanted.has(l.id) ? { ...l, enabled: wanted.get(l.id)! } : l)));
  };

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== GEV_ORIGIN || e.source !== frame.current?.contentWindow) return;
      if (e.data?.type === 'gev:ready') {
        // Al (re)cargarse empieza sin interfaz; se pide la lista de capas y sus cambios.
        setReady(true);
        setUi(false);
        frame.current?.contentWindow?.postMessage({ type: 'gev:watch-layers' }, GEV_ORIGIN);
        const v = initialView.current && GODEYE_VIEWS[initialView.current];
        if (v) frame.current?.contentWindow?.postMessage({ type: 'gev:view', view: { camera: v.camera, layers: v.layers } }, GEV_ORIGIN);
      } else if (e.data?.type === 'gev:layer-state' && Array.isArray(e.data.layers)) {
        // Mientras una capa cambia se conserva lo que ya se mostraba (la marca al pulsar).
        const incoming = (e.data.layers as unknown[]).filter(isGevLayer);
        setLayers((prev) => incoming.map((l) => (l.busy ? { ...l, enabled: prev.find((p) => p.id === l.id)?.enabled ?? l.enabled } : l)));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Si cambia la vista configurada con la app ya lista, se aplica sin recargar el marco.
  useEffect(() => {
    const v = view && GODEYE_VIEWS[view];
    if (ready && v) frame.current?.contentWindow?.postMessage({ type: 'gev:view', view: { camera: v.camera, layers: v.layers } }, GEV_ORIGIN);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  const enabledIds = layers.filter((l) => l.enabled).map((l) => l.id);
  const cameras = CAMERA_LAYERS.every((id) => enabledIds.includes(id));
  // Una vista solo conserva las capas que nombra: se envian las activas para no apagarlas.
  // Conserva las capas activas y anade las extra sin duplicar.
  const goTo = (place: keyof typeof PLACES, extra: string[] = []) =>
    post({ type: 'gev:view', view: { camera: PLACES[place], layers: [...new Set([...enabledIds, ...extra])] } });
  const toggleCameras = () => setLayerState(CAMERA_LAYERS.map((layerId) => ({ layerId, enabled: !cameras })));
  const toggleUi = () => {
    post({ type: 'gev:ui', visible: !ui });
    setUi(!ui);
  };

  const iframe = (
    <iframe
      ref={frame}
      className="godeye-frame"
      data-compact={compact ? 'true' : undefined}
      title="God's Eye View"
      src={GEV_URL}
      allow="fullscreen"
      // Al recargarse, nada de lo anterior vale hasta el nuevo gev:ready.
      onLoad={() => {
        setReady(false);
        setLayers([]);
      }}
    />
  );
  if (compact) return iframe;

  return (
    <div className="godeye">
      <div className="row godeye-views" role="group" aria-label="Controles de God's Eye View">
        <Button size="sm" disabled={!ready} onClick={() => goTo('monforte')}>
          <MapPin size={14} aria-hidden /> Monforte de Lemos
        </Button>
        <Button size="sm" disabled={!ready} variant={cameras ? 'primary' : 'default'} aria-pressed={cameras} onClick={toggleCameras}>
          <Cctv size={14} aria-hidden /> Todas las cámaras
        </Button>
        <Button size="sm" disabled={!ready} variant={ui ? 'primary' : 'default'} aria-pressed={ui} onClick={toggleUi}>
          <PanelsTopLeft size={14} aria-hidden /> Interfaz de la app
        </Button>
        <Button size="sm" disabled={!ready} onClick={() => goTo('tierra')}>
          <Earth size={14} aria-hidden /> Tierra completa
        </Button>
        <Button
          size="sm"
          disabled={!ready || !realTraffic}
          aria-describedby={realTraffic ? undefined : 'godeye-traffic-hint'}
          onClick={() => goTo('monforteTrafico', ['traffic'])}
        >
          <CarFront size={14} aria-hidden /> Monforte · tráfico real
        </Button>
        {!realTraffic && (
          <span id="godeye-traffic-hint" className="faint">
            Sin tráfico real: {TRAFFIC_ISSUES[trafficIssue ?? ''] ?? "God's Eye View no responde"}.
          </span>
        )}
      </div>
      {iframe}
      <LayerButtons layers={layers} disabled={!ready} onToggle={(l) => setLayerState([{ layerId: l.id, enabled: !l.enabled }])} />
    </div>
  );
}

// Las mismas capas que el panel «capas de datos» de la app, agrupadas igual, en botones grandes.
function LayerButtons({ layers, disabled, onToggle }: { layers: GevLayer[]; disabled: boolean; onToggle: (layer: GevLayer) => void }) {
  if (!layers.length) return null;
  const groups = [...new Set(layers.map((l) => l.group))];
  return (
    <section className="godeye-layers" aria-label="Capas de datos">
      {groups.map((group, i) => (
        <div key={group} className="godeye-layer-group" role="group" aria-labelledby={`godeye-group-${i}`}>
          <h2 id={`godeye-group-${i}`}>{group}</h2>
          <div className="row godeye-layer-row">
            {layers
              .filter((l) => l.group === group)
              .map((l) => (
                <Button
                  key={l.id}
                  size="sm"
                  variant={l.enabled ? 'primary' : 'default'}
                  aria-pressed={l.enabled}
                  aria-busy={l.busy || undefined}
                  disabled={disabled}
                  onClick={() => onToggle(l)}
                >
                  {l.icon && <span aria-hidden>{l.icon}</span>}
                  {l.name}
                </Button>
              ))}
          </div>
        </div>
      ))}
    </section>
  );
}
