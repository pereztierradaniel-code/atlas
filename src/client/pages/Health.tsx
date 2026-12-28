import { useParams } from 'react-router';
import { SectionTabs, TabPanel } from '../components/SectionTabs';
import { SECCIONES, tabDe } from '../lib/routes';
import { NutritionTab } from './health/Nutrition';
import { GymTab } from './health/Gym';
import { SleepTab } from './health/Sleep';
import { MoodTab } from './health/Mood';
import { BodyMap } from './health/BodyMap';
import { ConclusionTab } from './health/Conclusion';

const SECCION = SECCIONES.find((s) => s.to === '/salud')!;

export function HealthPage() {
  const { tab } = useParams();
  const current = tabDe(SECCION, tab);
  return (
    <>
      <SectionTabs seccion={SECCION} value={current} />
      <TabPanel id={current}>
        {current === 'gimnasio' && (
          <div className="stack">
            <GymTab />
            <BodyMap />
          </div>
        )}
        {current === 'nutricion' && <NutritionTab />}
        {current === 'sueno' && <SleepTab />}
        {current === 'animo' && <MoodTab />}
        {current === 'conclusion' && <ConclusionTab />}
      </TabPanel>
    </>
  );
}
