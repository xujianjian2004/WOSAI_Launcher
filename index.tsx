import ReactDOM from 'react-dom/client';
import './index.css';
import './theme-fx.css';
import App from './App';
import { FloatingWindow } from './components/FloatingWindow';
import { ThemeProvider } from './ThemeContext';
import { LanguageProvider } from './i18n';

const rootElement = document.getElementById('root');
if (!rootElement) {
    throw new Error('Could not find root element to mount to');
}

const isFloatWindow = new URLSearchParams(window.location.search).get('float') === '1';
if (isFloatWindow) document.documentElement.classList.add('float-window');

const root = ReactDOM.createRoot(rootElement);
root.render(
    <LanguageProvider>
        {isFloatWindow ? (
            <FloatingWindow />
        ) : (
            <ThemeProvider>
                <App />
            </ThemeProvider>
        )}
    </LanguageProvider>
);
