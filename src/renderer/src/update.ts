import { create } from 'zustand'
import type { UpdateStatus } from '@shared/types'

/** Whether the installed app has a newer build waiting (see src/main/builds.ts). */
export const useUpdate = create<UpdateStatus>()(() => ({ ready: false, sourceDir: null }))

void window.api.update.status().then((s) => useUpdate.setState(s))
window.api.update.onStatus((s) => useUpdate.setState(s))
