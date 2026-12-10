/**
 * Legacy V1 Presentation Bootloader.
 *
 * Isolates all legacy V1 stylesheets and `App.tsx` behind a dynamic boundary so
 * launching `?v2=1` never injects a single V1 CSS rule into the document.
 */

import './styles/tokens.css';
import './styles/ghibli-ui.css';
import './styles/game.css';
import './styles/j92.css';
import './styles/home-slice.css';
import './styles/route11-slice.css';
import './styles/battle-slice.css';
import './styles/party-slice.css';
import './styles/loading-mobile.css';
import './styles/feedback-ux.css';
import App from './App.tsx';

export default App;
