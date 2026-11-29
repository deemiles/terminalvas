import { createRoot } from 'react-dom/client'
import '../tokens.css'
import '../mascot.css'
import './notch.css'
import { NotchIsland } from './NotchIsland'

createRoot(document.getElementById('root')!).render(<NotchIsland />)
