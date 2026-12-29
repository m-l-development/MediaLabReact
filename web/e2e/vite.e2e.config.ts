import { mergeConfig } from 'vite'
import base from '../vite.config.ts'

/**
 * Utviklingsserveren for nettlesertestene (Q-07): som vite.config.ts, men uten filovervåking og HMR.
 * En fil som endres mens testene går (git-operasjoner, en annen agent, redigering) ga ellers «hmr update»/«page reload»
 * til alle åpne testsider, med «net::ERR_ABORTED; frame was detached» og tidsavbrudd som følge (sett i QA-loggen
 * vite-5184.log). Testene trenger aldri HMR; serveren startes på nytt for hver kjøring (reuseExistingServer: false).
 */
export default mergeConfig(base, { server: { hmr: false, watch: null } })
