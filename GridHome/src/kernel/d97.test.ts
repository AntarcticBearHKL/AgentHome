import { describe, expect, it } from 'vitest'
import { demoHouse, withDryer } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import type { Action, AgentController, ControllerContext } from './types'

/** Commits to a cook with nothing switched on, then sleeps. */
class CookNoHob implements AgentController {
  name = 'cook-no-hob'
  wakes: Array<{ minute: number; arrival?: string }> = []
  async decide(ctx: ControllerContext): Promise<Action> {
    this.wakes.push({ minute: ctx.minute, arrival: ctx.arrival })
    if (this.wakes.length === 1) return { type: 'do', activity: 'cook', minutes: 20, intent: 'cook' }
    return { type: 'do', activity: 'sleep', minutes: 1400, intent: 'sleep' }
  }
}

describe('D-97 rejected commitments', () => {
  it('protects a single chair from simultaneous use and routes leaving through go_out', async () => {
    const c = demoHouse(102)
    c.people=c.people.slice(0,2)
    c.positions={p1:'living',p2:'living'}
    const seats:boolean[]=[]
    await runDay(c,{name:'shared chair',async decide(ctx){
      if (ctx.minute===0) {
        expect((await ctx.api!.check!({type:'do',activity:'out',minutes:5,intent:'leave'})).ok).toBe(false)
        seats.push((await ctx.api!.execute({type:'use',id:'chair1',action:'sit',intent:'sit'})).ok)
        return {type:'do',activity:'read_or_rest',minutes:10,intent:'read'}
      }
      return {type:'do',activity:'sleep',minutes:1440,intent:'rest'}
    }},TraceLibrary.empty())
    expect(seats).toEqual([true,false])
  })
  it('upgrades a legacy rack once and keeps the original layout available for replay', () => {
    const old = demoHouse(102)
    const machine = old.objects.find(o=>o.type==='dryer')!
    machine.type = 'drying_rack'
    machine.id = 'rack'
    const upgraded = withDryer(old)
    expect(upgraded.objects.filter(o=>o.type==='dryer')).toHaveLength(1)
    expect(upgraded.objects.some(o=>o.type==='drying_rack')).toBe(false)
    expect(old.objects.some(o=>o.type==='drying_rack')).toBe(true)
    expect(withDryer(upgraded)).toBe(upgraded)
  })

  it('resumes the remaining dryer trace at 04:00 and keeps the clothes inside until unload', async () => {
    const c = demoHouse(98)
    c.people = c.people.slice(0,1)
    c.positions = {p1:'kitchen'}
    const dryer = c.objects.find(o=>o.type==='dryer')!
    dryer.state = {running:true,load:2}
    dryer.running = {kind:'trace', startedAt:1439, durationMin:3, energyWh:30,
      powerW:[800,600,400], action:'start', traceId:'test:dryer', userId:'p1'}
    const outcomes: boolean[] = []
    const run = await runDay(c,{ name:'overnight', async decide(ctx) {
      if (ctx.minute===0 || ctx.minute===2) {
        outcomes.push((await ctx.api!.execute({type:'use',id:'dryer',action:'unload',intent:'collect clothes'})).ok)
        if(ctx.minute===2) return {type:'yield',intent:'busy'}
      }
      return {type:'do',activity:'sleep',minutes:ctx.minute===0 ? 2 : 1440,intent:'rest'}
    }},TraceLibrary.empty())
    expect(outcomes).toEqual([false,true])
    expect(run.power.filter(p=>p.deviceId==='dryer').slice(0,3).map(p=>p.w)).toEqual([600,400,1])
    expect(run.stocks?.clothesClean).toBe(c.stocks.clothesClean+2)
  })
  it('requires wet clothes and a complete drying cycle; unload returns exactly the load once', async () => {
    const c = demoHouse(97)
    c.people = c.people.slice(0,1)
    c.positions = { p1: 'kitchen' }
    c.stocks.clothesWet = 2
    const outcomes: boolean[] = []
    const steps = ['start','unload','load','start','unload','unload','unload']
    let index = 0
    const run = await runDay(c,{ name:'dryer sequence', async decide(ctx) {
      while (index < steps.length) {
        const action = steps[index++]!
        const r = await ctx.api!.execute({type:'use',id:'dryer',action,intent:action})
        outcomes.push(r.ok)
        if (r.endsWake) return {type:'yield',intent:'busy'}
        if (index === 5) return {type:'do',activity:'other',minutes:180,intent:'wait'}
      }
      return {type:'do',activity:'other',minutes:1440,intent:'wait'}
    }},TraceLibrary.empty())
    expect(outcomes).toEqual([false,false,true,true,false,true,false])
    expect(run.stocks?.clothesWet).toBe(0)
    expect(run.stocks?.clothesClean).toBe(c.stocks.clothesClean+2)
    expect(run.power.some(p => p.deviceId==='dryer' && p.w>1)).toBe(true)
  })
  it('rejects dirty dishwasher unloading, invalid timers and a cooking appliance in a different room', async () => {
    const c = demoHouse(97)
    c.people = c.people.slice(0, 1)
    c.positions = { p1: 'kitchen' }
    c.stocks.dishwasherLoad = 2
    const results: boolean[] = []
    await runDay(c, { name: 'invalid sequences', async decide(ctx) {
      if (ctx.minute === 0) {
        const actions: Action[] = [
          { type: 'use', id: 'dishwasher', action: 'unload', intent: 'unload' },
          { type: 'use', id: 'oven', action: 'on', params: { minutes: -3 }, intent: 'bake' },
          { type: 'use', id: 'hob', action: 'on', intent: 'cook' },
          { type: 'do', activity: 'cook', minutes: 10, room: 'living', objectId: 'hob', intent: 'cook elsewhere' },
        ]
        for (const a of actions) results.push((await ctx.api!.execute(a)).ok)
      }
      return { type: 'do', activity: 'sleep', minutes: 1440, intent: 'rest' }
    } }, TraceLibrary.empty())
    expect(results).toEqual([false,false,true,false])
  })
  it('a commitment the kernel rejects leads to a wake one minute later with the reason', async () => {
    const c = demoHouse(61)
    c.people = c.people.slice(0, 1)
    c.positions = { p1: 'kitchen' }
    const ctl = new CookNoHob()
    const run = await runDay(c, ctl, TraceLibrary.empty())
    expect(run.events.some((e) => e.type === 'liveness_violation')).toBe(false)
    expect(ctl.wakes[1]?.minute).toBe(1)
    expect(ctl.wakes[1]?.arrival).toContain('✗ do(cook)')
  })

})

describe('D-97 plan cap counts timed use steps', () => {
  it('a plan with a timed use and a long rest is cut at 120 minutes after it started', async () => {
    const c = demoHouse(63)
    c.people = c.people.slice(0, 1)
    c.positions = { p1: 'kitchen' }
    c.stocks.dishesDirty = 20
    let n = 0
    const starts: number[] = []
    const ctl: AgentController = {
      name: 'cap',
      decide: async (ctx) => {
        n += 1
        starts.push(ctx.minute)
        if (n === 1) {
          return {
            type: 'plan', intent: 'wash then rest', steps: [
              { tool: 'use', id: 'sink', action: 'wash_dishes', params: { n: 20 } },
              { tool: 'do', activity: 'read_or_rest', minutes: 180 },
            ],
          } as unknown as Action
        }
        return { type: 'do', activity: 'sleep', minutes: 1400, intent: 'sleep' }
      },
    }
    await runDay(c, ctl, TraceLibrary.empty())
    expect(starts[1]).toBeLessThanOrEqual(120)
  })
})

describe('D-97 a do in another room counts the walk', () => {
  it('walking then a long activity wakes the person within 120 minutes', async () => {
    const c = demoHouse(64)
    c.people = c.people.slice(0, 1)
    c.positions = { p1: 'bedroom1' }
    const starts: number[] = []
    const ctl: AgentController = {
      name: 'crossdo',
      decide: async (ctx) => {
        starts.push(ctx.minute)
        if (starts.length === 1) return { type: 'do', activity: 'read_or_rest', minutes: 120, room: 'living', intent: 'read' }
        return { type: 'do', activity: 'sleep', minutes: 1400, intent: 'sleep' }
      },
    }
    await runDay(c, ctl, TraceLibrary.empty())
    expect(starts[1]! - starts[0]!).toBeLessThanOrEqual(120)
  })
})

describe('D-97 a plan step reached by walking respects the plan cap', () => {
  it('rest, then walk to another room for a long activity: woken within 120 minutes of the plan start', async () => {
    const c = demoHouse(65)
    c.people = c.people.slice(0, 1)
    c.positions = { p1: 'bedroom1' }
    const starts: number[] = []
    const ctl: AgentController = {
      name: 'plan-cross',
      decide: async (ctx) => {
        starts.push(ctx.minute)
        if (starts.length === 1) {
          return {
            type: 'plan', intent: 'evening', steps: [
              { tool: 'do', activity: 'read_or_rest', minutes: 80 },
              { tool: 'do', activity: 'watch_tv', minutes: 60, room: 'living' },
            ],
          } as unknown as Action
        }
        return { type: 'do', activity: 'sleep', minutes: 1400, intent: 'sleep' }
      },
    }
    await runDay(c, ctl, TraceLibrary.empty())
    expect(starts[1]! - starts[0]!).toBeLessThanOrEqual(120)
  })
})
