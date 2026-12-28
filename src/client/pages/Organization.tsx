import { useParams } from 'react-router';
import { SectionTabs, TabPanel } from '../components/SectionTabs';
import { SECCIONES, tabDe } from '../lib/routes';
import { ProjectsTab } from './org/Projects';
import { DailyTab } from './org/Daily';
import { OrganizerTab } from './org/Organizer';
import { TareasTab } from './org/Tareas';

const SECCION = SECCIONES.find((s) => s.to === '/organizacion')!;

export function OrganizationPage() {
  const { tab } = useParams();
  const current = tabDe(SECCION, tab);
  return (
    <>
      <SectionTabs seccion={SECCION} value={current} />
      <TabPanel id={current}>
        {current === 'organizador' && <OrganizerTab />}
        {current === 'tareas' && <TareasTab />}
        {current === 'proyectos' && <ProjectsTab />}
        {current === 'daily' && <DailyTab />}
      </TabPanel>
    </>
  );
}
