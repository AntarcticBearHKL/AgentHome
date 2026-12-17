import type { Action, AgentController, ControllerContext } from './types'
import { isCommitment } from './commitment'

interface Step {
  at: number
  action: Action
}

function use(id: string, action: string, params: Record<string, unknown> | undefined, intent: string): Action {
  return { type: 'use', id, action, params, intent }
}

function stepsFor(personId: string): Step[] {
  if (personId === 'p2') {
    return [
      { at: 0, action: { type: 'do', activity: 'sleep', minutes: 180, intent: 'sleep until morning' } },
      { at: 180, action: { type: 'do', activity: 'personal_care', minutes: 20, intent: 'get ready' } },
      { at: 200, action: { type: 'go_to', room: 'bathroom', intent: 'take a shower' } },
      { at: 201, action: use('shower', 'shower', { minutes: 15 }, 'wash') },
      { at: 216, action: use('hair_dryer', 'dry', { minutes: 5 }, 'dry hair') },
      { at: 221, action: { type: 'do', activity: 'personal_care', minutes: 10, intent: 'finish getting ready' } },
      { at: 231, action: use('fridge', 'take', { item: 'breakfast' }, 'get breakfast') },
      { at: 232, action: { type: 'do', activity: 'eat', minutes: 10, intent: 'eat breakfast' } },
      { at: 253, action: { type: 'go_out', purpose: 'shopping', return_at: '21:00', intent: 'go shopping' } },
      { at: 1020, action: { type: 'go_to', room: 'living', intent: 'sit down' } },
      { at: 1021, action: use('tv', 'on', undefined, 'watch something') },
      { at: 1022, action: { type: 'do', activity: 'watch_tv', minutes: 120, intent: 'relax' } },
      { at: 1142, action: use('tv', 'off', undefined, 'stop watching') },
      { at: 1143, action: { type: 'go_to', room: 'bedroom2', intent: 'go to bed' } },
      { at: 1144, action: use('light_bed2', 'on', undefined, 'light the bedroom') },
      { at: 1145, action: { type: 'do', activity: 'sleep', minutes: 295, intent: 'sleep' } },
    ]
  }
  if (personId === 'p3') {
    return [
      { at: 0, action: { type: 'do', activity: 'sleep', minutes: 180, intent: 'sleep' } },
      { at: 180, action: { type: 'do', activity: 'sleep', minutes: 60, intent: 'sleep a little longer' } },
      { at: 240, action: use('fridge', 'take', { item: 'breakfast' }, 'get breakfast') },
      { at: 241, action: { type: 'do', activity: 'eat', minutes: 10, intent: 'eat breakfast' } },
      { at: 262, action: { type: 'go_out', purpose: 'school', return_at: '17:00', intent: 'go to school' } },
      { at: 780, action: { type: 'go_to', room: 'living', intent: 'come home' } },
      { at: 781, action: use('tv', 'on', undefined, 'watch TV') },
      { at: 782, action: { type: 'do', activity: 'watch_tv', minutes: 60, intent: 'relax' } },
      { at: 842, action: use('tv', 'off', undefined, 'stop watching') },
      { at: 843, action: { type: 'go_to', room: 'bedroom2', intent: 'go to bed' } },
      { at: 844, action: use('light_bed2', 'on', undefined, 'light the bedroom') },
      { at: 845, action: { type: 'do', activity: 'sleep', minutes: 300, intent: 'sleep' } },
    ]
  }
  return [
    { at: 0, action: { type: 'do', activity: 'sleep', minutes: 180, intent: 'sleep' } },
    { at: 180, action: { type: 'do', activity: 'personal_care', minutes: 20, intent: 'get ready' } },
    { at: 200, action: use('kettle', 'boil', undefined, 'make tea') },
    { at: 201, action: use('toaster', 'toast', undefined, 'make toast') },
    { at: 202, action: use('fridge', 'take', { item: 'breakfast' }, 'get breakfast') },
    { at: 203, action: { type: 'do', activity: 'eat', minutes: 10, intent: 'eat breakfast' } },
    { at: 223, action: { type: 'go_to', room: 'living', intent: 'start work' } },
    { at: 224, action: use('light_living', 'on', undefined, 'light the room') },
    { at: 225, action: use('computer', 'on', undefined, 'start working') },
    { at: 226, action: { type: 'do', activity: 'work_or_study_at_home', minutes: 90, intent: 'work' } },
    { at: 318, action: use('dishwasher', 'load', { n: 6 }, 'load the breakfast dishes') },
    { at: 319, action: use('dishwasher', 'start', { program: 'standard' }, 'run the dishwasher') },
    { at: 320, action: { type: 'go_to', room: 'kitchen', intent: 'do the laundry' } },
    { at: 321, action: use('washer', 'load', undefined, 'load the washing machine') },
    { at: 322, action: use('washer', 'start', { program: 'standard' }, 'start the washing machine') },
    { at: 323, action: { type: 'do', activity: 'laundry', minutes: 60, intent: 'do the laundry' } },
    { at: 383, action: { type: 'go_to', room: 'living', intent: 'take a break' } },
    { at: 384, action: use('tv', 'on', undefined, 'watch TV') },
    { at: 385, action: { type: 'do', activity: 'watch_tv', minutes: 120, intent: 'watch TV' } },
    { at: 505, action: { type: 'go_to', room: 'kitchen', intent: 'cook dinner' } },
    { at: 506, action: use('hob', 'on', { level: 'medium' }, 'start cooking') },
    { at: 507, action: { type: 'do', activity: 'cook', minutes: 30, intent: 'cook dinner' } },
    { at: 537, action: use('hob', 'off', undefined, 'finish cooking') },
    { at: 538, action: { type: 'do', activity: 'eat', minutes: 30, intent: 'eat dinner' } },
    { at: 568, action: use('computer', 'off', undefined, 'stop working') },
    { at: 569, action: use('light_living', 'off', undefined, 'turn off the light') },
    { at: 570, action: { type: 'go_to', room: 'living', intent: 'sit down' } },
    { at: 571, action: use('tv', 'on', undefined, 'watch TV') },
    { at: 572, action: { type: 'do', activity: 'watch_tv', minutes: 120, intent: 'relax' } },
    { at: 692, action: use('tv', 'off', undefined, 'stop watching') },
    { at: 693, action: { type: 'go_to', room: 'bedroom1', intent: 'go to bed' } },
    { at: 694, action: use('light_bed1', 'on', undefined, 'light the bedroom') },
    { at: 695, action: { type: 'do', activity: 'sleep', minutes: 300, intent: 'sleep' } },
    { at: 995, action: use('light_bed1', 'off', undefined, 'turn off the light') },
    { at: 996, action: { type: 'go_to', room: 'kitchen', intent: 'load the dinner dishes' } },
    { at: 997, action: use('dishwasher', 'load', { n: 8 }, 'load the dinner dishes') },
    { at: 998, action: use('dishwasher', 'start', { program: 'standard' }, 'run the dishwasher') },
    { at: 999, action: { type: 'go_to', room: 'bedroom1', intent: 'go back to bed' } },
    { at: 1000, action: { type: 'do', activity: 'sleep', minutes: 350, intent: 'sleep' } },
    { at: 1350, action: { type: 'go_to', room: 'kitchen', intent: 'start a late wash' } },
    { at: 1351, action: use('washer', 'load', undefined, 'load the washing machine') },
    { at: 1352, action: use('washer', 'start', { program: 'standard' }, 'start the washing machine') },
    { at: 1353, action: { type: 'go_to', room: 'bedroom1', intent: 'go back to bed' } },
    { at: 1354, action: { type: 'do', activity: 'sleep', minutes: 86, intent: 'sleep until morning' } },
  ]
}

/**
 * Deterministic day script used for G0.  It is deliberately boring: it
 * exercises the event clock, travel, stocks, devices, standby and a
 * cross-midnight wash without any LLM.
 */
export class ScriptPolicy implements AgentController {
  name = 'script'
  private done = new Map<string, Set<number>>()

  async decide(ctx: ControllerContext): Promise<Action> {
    const steps = stepsFor(ctx.personId)
    const done = this.done.get(ctx.personId) ?? new Set<number>()
    this.done.set(ctx.personId, done)
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i] as Step
      if (done.has(i) || step.at > ctx.minute) continue
      const action = step.action
      if (isCommitment(action)) {
        const pre = await ctx.api?.check?.(action)
        if (pre && !pre.ok) {
          done.add(i)
          continue
        }
        done.add(i)
        return action
      }
      // Instant actions run through the same environment API as an LLM tool
      // call, so a refused action is skipped rather than suspending the person.
      const result = await ctx.api?.execute(action)
      done.add(i)
      if (result?.endsWake) return { type: 'yield', intent: 'walking to the next scripted step' }
    }
    const next = steps.find((s, i) => !done.has(i) && s.at > ctx.minute)
    const minutes = next ? Math.max(1, Math.min(120, next.at - ctx.minute)) : 15
    return { type: 'do', activity: 'other', minutes, intent: 'wait for the next part of the day' }
  }
}
