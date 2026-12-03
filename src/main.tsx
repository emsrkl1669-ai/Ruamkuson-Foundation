import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import firebaseConfig from '../firebase-applet-config.json';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const swUrl = `/sw.js?projectId=${encodeURIComponent(firebaseConfig.projectId)}&dbId=${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}`;
  navigator.serviceWorker.register(swUrl).catch(() => {
    // Non-blocking: React useResolvedMediaSrc fallback still handles /fb-media/* if SW is unavailable
  });
}

createRoot(document.getElementById('root')!).render(<App />);

