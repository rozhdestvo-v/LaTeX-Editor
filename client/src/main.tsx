import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import './styles.css';
import App from './App';

const scrollTimers = new WeakMap<Element, number>();
document.addEventListener('scroll', event => {
  const element = event.target;
  if (!(element instanceof Element)) return;
  element.classList.add('scroll-surface', 'is-scrolling');
  window.clearTimeout(scrollTimers.get(element));
  scrollTimers.set(element, window.setTimeout(() => element.classList.remove('is-scrolling'), 900));
}, {capture:true, passive:true});

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
