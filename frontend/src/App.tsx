import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { CockpitPage } from './pages/CockpitPage';
import { IncidentPage } from './pages/IncidentPage';
import { StartIncidentPage } from './pages/StartIncidentPage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<StartIncidentPage />} />
        <Route path="/cockpit" element={<CockpitPage />} />
        <Route path="/incident/:token" element={<IncidentPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
