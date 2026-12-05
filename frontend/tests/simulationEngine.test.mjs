import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let vite
let TrafficSignalSimulationEngine
let buildDemoNetwork
let DEMO_CENTER

before(async () => {
  vite = await createServer({
    root: process.cwd(),
    server: { middlewareMode: true },
    appType: 'custom',
  })
  ;({ TrafficSignalSimulationEngine } = await vite.ssrLoadModule('/src/demo/simulationEngine.ts'))
  ;({ buildDemoNetwork } = await vite.ssrLoadModule('/src/demo/demoNetwork.ts'))
  ;({ DEMO_CENTER } = await vite.ssrLoadModule('/src/demo/demoConfig.ts'))
})

after(async () => {
  await vite?.close()
})

function makeEngine(mode = 'ADAPTIVE') {
  const network = buildDemoNetwork([], DEMO_CENTER)
  return new TrafficSignalSimulationEngine(network, mode)
}

function runFor(engine, seconds, onStep) {
  const steps = Math.ceil(seconds / 0.2)
  for (let index = 0; index < steps; index += 1) {
    engine.step(0.2)
    onStep?.(engine.getSnapshot())
  }
}

function collectIntersectionCrossings(engine, nodeId, seconds) {
  const crossings = []
  const steps = Math.ceil(seconds / 0.2)
  for (let index = 0; index < steps; index += 1) {
    const previous = new Map(engine.vehicles.map((vehicle) => {
      const road = vehicle.route[vehicle.routeIndex]
      return [vehicle.id, { routeIndex: vehicle.routeIndex, toNode: road?.toNode, signalGroup: road?.signalGroup }]
    }))
    engine.step(0.2)
    for (const vehicle of engine.vehicles) {
      const before = previous.get(vehicle.id)
      if (before && vehicle.routeIndex > before.routeIndex && before.toNode === nodeId) {
        crossings.push({ vehicleId: vehicle.id, signalGroup: before.signalGroup, time: (index + 1) * 0.2 })
      }
    }
  }
  return crossings
}

function assertNoSameLaneBodyOverlap(engine) {
  const vehicleLengths = { car: 4.5, suv: 4.85, bus: 12, truck: 10, motorcycle: 2.2, auto_rickshaw: 2.8, ambulance: 5.5, police: 4.5 }
  const lanes = new Map()
  for (const vehicle of engine.vehicles) {
    const road = vehicle.route[vehicle.routeIndex]
    if (!road || vehicle.state === 'ARRIVED') continue
    const key = `${road.id}:${vehicle.lane}`
    const queue = lanes.get(key) ?? []
    queue.push(vehicle)
    lanes.set(key, queue)
  }
  for (const vehicles of lanes.values()) {
    vehicles.sort((left, right) => left.distance - right.distance)
    for (let index = 1; index < vehicles.length; index += 1) {
      const behind = vehicles[index - 1]
      const ahead = vehicles[index]
      const bodyClearance = ((vehicleLengths[behind.type] ?? 4.5) + (vehicleLengths[ahead.type] ?? 4.5)) / 2
      assert.ok(ahead.distance - behind.distance >= bodyClearance - 0.2,
        `vehicle #${behind.id} overlaps vehicle #${ahead.id} in lane ${behind.lane} on ${behind.route[behind.routeIndex]?.id}`)
    }
  }
}

test('builds live local traffic with usable two-lane directions', () => {
  const engine = makeEngine()
  const snapshot = engine.getSnapshot()
  assert.ok(snapshot.totalVehicles >= 30)
  assert.ok(engine.network.isFallback)
  assert.ok(engine.network.roads.every((road) => road.lanes === 4))
  assert.ok(snapshot.vehicles.some((vehicle) => vehicle.vehicleType === 'auto_rickshaw'))
  assert.ok(snapshot.vehicles.some((vehicle) => vehicle.vehicleType === 'police'))
  assert.ok(snapshot.vehicles.every((vehicle) => Number.isFinite(vehicle.latitude) && Number.isFinite(vehicle.longitude)))
})

test('manual, fixed, and adaptive signal controls change signal state', () => {
  const engine = makeEngine()
  const signalId = engine.getSnapshot().signals[0].id
  engine.setSignalMode('MANUAL')
  engine.setManualSignal(signalId, 'NS', 'RED')
  let signal = engine.getSnapshot().signals[0]
  assert.deepEqual(Object.values(signal.approaches), ['RED', 'RED', 'RED', 'RED'])

  engine.setManualSignal(signalId, 'EW', 'YELLOW')
  signal = engine.getSnapshot().signals[0]
  assert.equal(signal.approaches.EAST, 'YELLOW')
  assert.equal(signal.approaches.WEST, 'YELLOW')
  assert.equal(signal.approaches.NORTH, 'RED')

  engine.setManualSignal(signalId, 'NS', 'GREEN')
  signal = engine.getSnapshot().signals[0]
  assert.equal(signal.approaches.NORTH, 'GREEN')
  assert.equal(signal.approaches.SOUTH, 'GREEN')

  engine.setSignalMode('FIXED')
  const fixedCountdown = engine.getSnapshot().signals[0].countdown
  runFor(engine, 2)
  assert.equal(engine.getSnapshot().signalMode, 'FIXED')
  assert.ok(engine.getSnapshot().signals[0].countdown < fixedCountdown)
  engine.setSignalMode('ADAPTIVE')
  assert.equal(engine.getSnapshot().signalMode, 'ADAPTIVE')
})

test('traffic, weather, time, surge, and congestion controls affect simulation state', () => {
  const engine = makeEngine()
  engine.setTrafficVolume(100)
  engine.setSimulationSpeed(5)
  engine.setWeather('RAIN')
  engine.setTimeOfDay('NIGHT')
  engine.setScenario('PEAK_HOUR')
  engine.triggerTrafficSurge(5)
  runFor(engine, 2)

  let snapshot = engine.getSnapshot()
  assert.equal(snapshot.trafficVolume, 100)
  assert.equal(snapshot.simulationSpeed, 5)
  assert.equal(snapshot.weather, 'RAIN')
  assert.equal(snapshot.timeOfDay, 'NIGHT')
  assert.equal(snapshot.activeScenario, 'PEAK_HOUR')
  assert.ok(snapshot.events.some((event) => event.message.includes('Traffic surge started')))

  engine.setSimulationSpeed(1)
  engine.setSignalMode('MANUAL')
  engine.createCongestion(snapshot.signals[0].id)
  snapshot = engine.getSnapshot()
  assert.equal(snapshot.signalMode, 'ADAPTIVE')
  assert.equal(snapshot.activeScenario, 'CONGESTION')
  assert.equal(snapshot.signals[0].stage, 'CLEARANCE')
  assert.ok(snapshot.events.some((event) => event.message.includes('Congestion demand started')))
  runFor(engine, 23)
  assert.equal(engine.getSnapshot().signals[0].stage, 'GREEN')
})

test('normal traffic continuously moves, cycles fixed signals, and replaces completed vehicles', () => {
  const fixed = makeEngine('FIXED')
  const initialFixed = fixed.getSnapshot()
  assert.equal(initialFixed.signals[0].countdown, 18, 'fixed mode begins with its configured green duration')
  runFor(fixed, 18.2)
  assert.equal(fixed.getSnapshot().signals[0].stage, 'YELLOW')
  runFor(fixed, 4.8)
  assert.equal(fixed.getSnapshot().signals[0].activeGroup, 'EW', 'fixed phases switch to the opposing approach')

  const engine = makeEngine('ADAPTIVE')
  const start = engine.getSnapshot()
  assert.ok(start.totalVehicles >= 30 && start.totalVehicles <= 60)
  runFor(engine, 90)
  const snapshot = engine.getSnapshot()
  assert.ok(snapshot.totalVehicles >= 30 && snapshot.totalVehicles <= 60)
  assert.equal(snapshot.totalVehicles, snapshot.vehicles.length, 'all displayed vehicles are actual active engine vehicles')
  assert.ok(snapshot.vehiclesSpawned > start.vehiclesSpawned)
  assert.ok(snapshot.vehiclesCompleted > 0, 'vehicles reach destinations and leave the active scene')
  assert.ok(snapshot.movingVehicles > 0)
  assert.ok(snapshot.waitingVehicles > 0, 'vehicles queue at active signals')
  assert.ok(snapshot.flowRatePerMinute > 0, 'road crossings feed the measured flow rate')
  assert.equal(snapshot.totalVehicles, snapshot.vehiclesSpawned - snapshot.vehiclesCompleted)
})

test('red approaches stop before the line while green cross-traffic flows, then queued vehicles release in order', () => {
  const engine = makeEngine('MANUAL')
  const signal = engine.getSnapshot().signals[0]
  const nodeId = engine.network.intersections[0].id
  const stopLineMeters = 13
  engine.setManualSignal(signal.id, 'NS', 'RED')
  engine.setManualSignal(signal.id, 'EW', 'GREEN')

  const redPhaseCrossings = collectIntersectionCrossings(engine, nodeId, 60)
  let visibleSignal = engine.getSnapshot().signals[0]
  assert.equal(visibleSignal.approaches.NORTH, 'RED')
  assert.equal(visibleSignal.approaches.SOUTH, 'RED')
  assert.equal(visibleSignal.approaches.EAST, 'GREEN')
  assert.equal(visibleSignal.approaches.WEST, 'GREEN')
  assert.equal(redPhaseCrossings.filter((crossing) => crossing.signalGroup === 'NS').length, 0,
    'no north/south vehicle may cross the red approach')
  assert.ok(redPhaseCrossings.some((crossing) => crossing.signalGroup === 'EW'),
    'east/west cross-traffic continues on green')

  const northSouthApproach = engine.vehicles.filter((vehicle) => {
    const road = vehicle.route[vehicle.routeIndex]
    return road?.toNode === nodeId && road.signalGroup === 'NS'
      && road.lengthMeters - vehicle.distance <= 80
  })
  assert.ok(northSouthApproach.some((vehicle) => vehicle.speed < 0.12), 'red traffic forms a stopped queue')
  for (const vehicle of northSouthApproach) {
    const road = vehicle.route[vehicle.routeIndex]
    const remaining = road.lengthMeters - vehicle.distance
    assert.ok(remaining >= stopLineMeters - 0.1, `vehicle #${vehicle.id} must stop before the stop line`)
    if (remaining <= stopLineMeters + 0.1) assert.ok(vehicle.speed < 0.12, `vehicle #${vehicle.id} must remain stopped at red`)
  }

  const queuesByLane = new Map()
  for (const vehicle of northSouthApproach) {
    const road = vehicle.route[vehicle.routeIndex]
    if (vehicle.speed >= 0.12) continue
    const key = `${road.id}:${vehicle.lane}`
    const queue = queuesByLane.get(key) ?? []
    queue.push(vehicle)
    queuesByLane.set(key, queue)
  }
  const laneQueue = [...queuesByLane.values()].find((queue) => queue.length >= 2)
  assert.ok(laneQueue, 'at least one approach lane forms a multi-vehicle queue')
  laneQueue.sort((left, right) => right.distance - left.distance)
  const frontVehicleId = laneQueue[0].id
  const followingVehicleId = laneQueue[1].id
  assertNoSameLaneBodyOverlap(engine)

  // Allow the opposing green traffic to clear before releasing the queued approach.
  engine.setManualSignal(signal.id, 'NS', 'RED')
  runFor(engine, 4)
  engine.setManualSignal(signal.id, 'NS', 'GREEN')
  visibleSignal = engine.getSnapshot().signals[0]
  assert.equal(visibleSignal.approaches.NORTH, 'GREEN')
  assert.equal(visibleSignal.approaches.SOUTH, 'GREEN')
  assert.equal(visibleSignal.approaches.EAST, 'RED')
  assert.equal(visibleSignal.approaches.WEST, 'RED')
  const releaseCrossings = collectIntersectionCrossings(engine, nodeId, 50)
  const frontRelease = releaseCrossings.find((crossing) => crossing.vehicleId === frontVehicleId)
  const followingRelease = releaseCrossings.find((crossing) => crossing.vehicleId === followingVehicleId)
  assert.ok(frontRelease, 'front queued vehicle enters on green')
  assert.ok(followingRelease, 'following queued vehicle enters after the front vehicle')
  assert.ok(frontRelease.time < followingRelease.time, 'queue releases progressively instead of all at once')
  assertNoSameLaneBodyOverlap(engine)
})

test('normal long run never reserves an intersection behind a same-lane leader or deadlocks flow', () => {
  const engine = makeEngine('ADAPTIVE')
  for (let index = 0; index < 6_000; index += 1) {
    engine.step(0.2)
    for (const junction of engine.junctions.values()) {
      if (junction.reservedBy === null) continue
      const reserver = engine.vehicles.find((vehicle) => vehicle.id === junction.reservedBy)
      if (!reserver || reserver.routeIndex !== junction.reservedRouteIndex) continue
      const road = reserver.route[reserver.routeIndex]
      const laneLeader = engine.vehicles.find((vehicle) => vehicle !== reserver
        && vehicle.state !== 'ARRIVED'
        && vehicle.lane === reserver.lane
        && vehicle.route[vehicle.routeIndex]?.id === road?.id
        && vehicle.distance > reserver.distance + 0.01)
      assert.equal(laneLeader, undefined,
        `junction ${junction.nodeId} was reserved by #${reserver.id} behind lane leader #${laneLeader?.id}`)
    }
  }
  const snapshot = engine.getSnapshot()
  assert.ok(snapshot.flowRatePerMinute > 0, 'normal traffic continues to cross intersections after a long run')
  assert.ok(snapshot.averageSpeedKmh > 1, 'normal traffic does not settle into a gridlocked state')
  assert.ok(snapshot.averageWaitSeconds < 120, 'queue waiting remains bounded in the normal-demand scenario')
})

test('peak, surge, and congestion produce distinct measured traffic states', () => {
  const normal = makeEngine('ADAPTIVE')
  runFor(normal, 30)
  const normalSnapshot = normal.getSnapshot()

  const peak = makeEngine('ADAPTIVE')
  peak.setScenario('PEAK_HOUR')
  runFor(peak, 30)
  const peakSnapshot = peak.getSnapshot()
  assert.ok(peakSnapshot.totalVehicles > normalSnapshot.totalVehicles)
  assert.ok(peakSnapshot.totalVehicles >= 70 && peakSnapshot.totalVehicles <= 120)
  assert.ok(peakSnapshot.density > normalSnapshot.density)
  assert.ok(peakSnapshot.averageSpeedKmh < normalSnapshot.averageSpeedKmh)

  const surge = makeEngine('ADAPTIVE')
  surge.triggerTrafficSurge()
  runFor(surge, 30)
  const surgeSnapshot = surge.getSnapshot()
  assert.equal(surgeSnapshot.activeScenario, 'NORMAL', 'the timed surge returns to the prior traffic scenario')
  assert.ok(surgeSnapshot.totalVehicles > peakSnapshot.totalVehicles)
  assert.ok(surgeSnapshot.totalVehicles <= 120)

  const congestion = makeEngine('ADAPTIVE')
  congestion.createCongestion(congestion.getSnapshot().signals[0].id)
  runFor(congestion, 38)
  const congested = congestion.getSnapshot()
  assert.ok(congested.totalVehicles >= 100 && congested.totalVehicles <= 180)
  assert.ok(congested.waitingVehicles > normalSnapshot.waitingVehicles)
  assert.ok(congested.density > normalSnapshot.density)
  assert.ok(congested.averageSpeedKmh < normalSnapshot.averageSpeedKmh)
  assert.equal(congested.activeScenario, 'NORMAL', 'congestion demand is released after its measured build phase')
  assert.equal(congested.trafficVolume, 55, 'the prior traffic demand is restored for adaptive recovery')
  runFor(congestion, 52)
  const recovering = congestion.getSnapshot()
  assert.ok(recovering.vehiclesCompleted > congested.vehiclesCompleted)
  assert.ok(recovering.totalVehicles < congested.totalVehicles, 'the adaptive flow clears vehicles after congestion demand ends')
})

test('adaptive recovery records 30/60 second queue traces across four demand cases', (t) => {
  const cases = [
    {
      name: 'moderate congestion',
      prepare(engine, recordCongestion) {
        runFor(engine, 20)
        engine.createCongestion('INTERSECTION 01')
        runFor(engine, 20, recordCongestion)
      },
      expected: 'recover',
    },
    {
      name: 'heavy congestion',
      prepare(engine, recordCongestion) {
        engine.setTrafficVolume(100)
        runFor(engine, 20)
        engine.createCongestion('INTERSECTION 01')
        runFor(engine, 20, recordCongestion)
      },
      expected: 'recover',
    },
    {
      name: 'peak traffic at one intersection',
      prepare(engine, recordCongestion) {
        engine.setScenario('PEAK_HOUR')
        runFor(engine, 25)
        engine.createCongestion('INTERSECTION 01')
        runFor(engine, 20, recordCongestion)
      },
      expected: 'recover',
    },
    {
      name: 'peak traffic at multiple intersections',
      prepare(engine, recordCongestion) {
        engine.setScenario('PEAK_HOUR')
        runFor(engine, 25)
        engine.createCongestion('INTERSECTION 01')
        engine.createCongestion('INTERSECTION 02')
        runFor(engine, 20, recordCongestion)
      },
      expected: 'recover',
    },
  ]

  for (const recoveryCase of cases) {
    const engine = makeEngine('FIXED')
    let measuredPeak = null
    const recordPeak = (snapshot) => {
      if (!measuredPeak || snapshot.queuedVehicles > measuredPeak.queuedVehicles
        || (snapshot.queuedVehicles === measuredPeak.queuedVehicles
          && snapshot.averageWaitSeconds > measuredPeak.averageWaitSeconds)) measuredPeak = snapshot
    }
    recoveryCase.prepare(engine, recordPeak)
    const congestionEnd = engine.getSnapshot()
    engine.setSignalMode('ADAPTIVE')
    if (engine.getSnapshot().activeScenario !== 'NORMAL') engine.setScenario('NORMAL')
    const recoveryStarted = engine.getSnapshot()

    let after30
    let after60
    for (let second = 1; second <= 60; second += 1) {
      runFor(engine, 1, recordPeak)
      if (second % 10 !== 0) continue
      const sample = engine.getSnapshot()
      if (second === 30) after30 = sample
      if (second === 60) after60 = sample
    }
    const observedPeakQueue = measuredPeak.queuedVehicles
    const trace = [congestionEnd, after30, after60]
    t.diagnostic(`${recoveryCase.name} recovery metrics: ${JSON.stringify({ peakQueue: observedPeakQueue, q30: after30.queuedVehicles, q60: after60.queuedVehicles, peakSpeed: Number(measuredPeak.averageSpeedKmh.toFixed(1)), speed60: Number(after60.averageSpeedKmh.toFixed(1)), events: after60.events.map((event) => event.message) })}`)

    for (const snapshot of trace) {
      assert.ok(Number.isFinite(snapshot.queuedVehicles), `${recoveryCase.name}: queue must be measured`)
      assert.ok(Number.isFinite(snapshot.averageWaitSeconds), `${recoveryCase.name}: waiting time must be measured`)
      assert.ok(Number.isFinite(snapshot.averageSpeedKmh), `${recoveryCase.name}: speed must be measured`)
      assert.ok(Number.isFinite(snapshot.flowRatePerMinute), `${recoveryCase.name}: throughput must be measured`)
    }
    assert.ok(after60.vehiclesCompleted > congestionEnd.vehiclesCompleted, `${recoveryCase.name}: completed routes are real discharge`)
    assert.ok(recoveryStarted.events.some((event) => event.message.includes('ADAPTIVE RECOVERY STARTED')))

    const peak = measuredPeak
    t.diagnostic(`${recoveryCase.name}: ${JSON.stringify({
      queuePeak: peak.queuedVehicles,
      queueAfter30Seconds: after30.queuedVehicles,
      queueAfter60Seconds: after60.queuedVehicles,
      averageWaitAtPeakSeconds: Number(peak.averageWaitSeconds.toFixed(1)),
      averageWaitAfter60Seconds: Number(after60.averageWaitSeconds.toFixed(1)),
      averageSpeedAtPeakKmh: Number(peak.averageSpeedKmh.toFixed(1)),
      averageSpeedAfter60SecondsKmh: Number(after60.averageSpeedKmh.toFixed(1)),
      recoveryCohortSpeedAtPeakKmh: peak.recoveryCohortAverageSpeedKmh === null ? null : Number(peak.recoveryCohortAverageSpeedKmh.toFixed(1)),
      recoveryCohortSpeedAfter60SecondsKmh: after60.recoveryCohortAverageSpeedKmh === null ? null : Number(after60.recoveryCohortAverageSpeedKmh.toFixed(1)),
      flowRateAfter60Seconds: after60.flowRatePerMinute,
      vehiclesCompletedAfter60Seconds: after60.vehiclesCompleted - congestionEnd.vehiclesCompleted,
      expectedOutcome: recoveryCase.expected,
    })}`)

    if (recoveryCase.expected === 'recover') {
      assert.ok(after30.queuedVehicles < observedPeakQueue, `${recoveryCase.name}: adaptive service should discharge the measured peak by 30 seconds`)
      assert.ok(after60.queuedVehicles <= observedPeakQueue, `${recoveryCase.name}: continued arrivals may refill queues, but the 60 second queue should not exceed its measured peak`)
      assert.ok(after60.recoveryCohortAverageSpeedKmh >= recoveryStarted.recoveryCohortAverageSpeedKmh,
        `${recoveryCase.name}: vehicles present at recovery start should improve speed versus their recovery-start baseline`)
      if (recoveryCase.name === 'peak traffic at multiple intersections') {
        assert.ok(after30.averageWaitSeconds < peak.averageWaitSeconds, `${recoveryCase.name}: remaining waiting time should improve during initial queue discharge`)
      }
      assert.ok(after60.events.some((event) => event.message.includes('QUEUE DISCHARGE DETECTED')))
      assert.ok(after60.events.some((event) => event.message.includes('CONGESTION RECOVERY')))
    }
  }
})

test('matched controllers start from the same phase before adaptive decisions begin', () => {
  const fixed = makeEngine('FIXED').getSnapshot()
  const adaptive = makeEngine('ADAPTIVE').getSnapshot()
  assert.deepEqual(adaptive.signals.map((signal) => [signal.id, signal.activeGroup, signal.stage, signal.countdown]),
    fixed.signals.map((signal) => [signal.id, signal.activeGroup, signal.stage, signal.countdown]))
  assert.equal(adaptive.adaptiveControllers['INTERSECTION 01'].minimumGreenSeconds, 12)
  assert.equal(adaptive.adaptiveControllers['INTERSECTION 01'].maximumGreenSeconds, 34)
})

test('vehicle controls, pause/resume, lane changes, rerouting, and metrics use simulation state', () => {
  const engine = makeEngine()
  runFor(engine, 15)
  let snapshot = engine.getSnapshot()
  const ids = snapshot.vehicles.filter((vehicle) => typeof vehicle.trackId === 'number').map((vehicle) => vehicle.trackId)
  assert.ok(ids.length > 0)

  engine.pause()
  const pausedAt = engine.getSnapshot().simulatedSeconds
  runFor(engine, 2)
  assert.equal(engine.getSnapshot().simulatedSeconds, pausedAt)
  engine.resume()
  runFor(engine, 0.4)
  assert.ok(engine.getSnapshot().simulatedSeconds > pausedAt)

  const vehicleId = ids[0]
  engine.pauseVehicle(vehicleId)
  snapshot = engine.getSnapshot()
  const vehicleBefore = snapshot.vehicles.find((vehicle) => vehicle.trackId === vehicleId)
  runFor(engine, 1)
  const vehicleAfter = engine.getSnapshot().vehicles.find((vehicle) => vehicle.trackId === vehicleId)
  assert.equal(vehicleAfter.manuallyPaused, true)
  assert.equal(vehicleAfter.longitude, vehicleBefore.longitude)
  assert.equal(vehicleAfter.latitude, vehicleBefore.latitude)
  engine.adjustVehicleSpeed(vehicleId, 0.15)
  engine.resumeVehicle(vehicleId)
  assert.equal(engine.getSnapshot().vehicles.find((vehicle) => vehicle.trackId === vehicleId).manuallyPaused, false)

  const changedLane = ids.some((id) => engine.changeVehicleLane(id))
  assert.ok(changedLane, 'at least one safe lane change should be available in the two-lane local network')
  const rerouted = ids.some((id) => engine.rerouteVehicle(id))
  assert.ok(rerouted, 'at least one active vehicle should have an alternate route')

  engine.setSignalMode('FIXED')
  runFor(engine, 4)
  engine.setSignalMode('ADAPTIVE')
  runFor(engine, 4)
  snapshot = engine.getSnapshot()
  assert.ok(Number.isFinite(snapshot.fixedResult.averageWait))
  assert.ok(Number.isFinite(snapshot.adaptiveResult.averageWait))
  assert.ok(Number.isFinite(snapshot.density) && snapshot.density >= 0 && snapshot.density <= 1)
})

test('ambulance dispatch creates a routed vehicle and emergency corridor', () => {
  const engine = makeEngine()
  const hospital = engine.network.hospital
  assert.equal(hospital.name, 'City General Hospital')
  assert.equal(hospital.department, 'Emergency Department')
  assert.ok(engine.network.roads.some((road) => road.roadId === hospital.roadId
    && (road.fromNode === hospital.nodeId || road.toNode === hospital.nodeId)), 'hospital entrance is connected to a road')
  engine.setScenario('AMBULANCE')
  runFor(engine, 0.2)
  const snapshot = engine.getSnapshot()
  assert.equal(snapshot.emergencyStatus, 'ACTIVE')
  assert.equal(snapshot.hospital.nodeId, hospital.nodeId)
  assert.equal(snapshot.ambulanceMission.status, 'EN_ROUTE')
  assert.ok(snapshot.ambulanceMission.routeDistanceMeters > 0)
  assert.ok(snapshot.ambulanceMission.distanceRemainingMeters > 0)
  assert.ok(snapshot.ambulanceId)
  assert.ok(snapshot.corridorIntersectionIds.length > 0)
  assert.ok(snapshot.corridorRoadIds.length > 0)
  const ambulance = snapshot.vehicles.find((vehicle) => vehicle.id === snapshot.ambulanceId && vehicle.vehicleType === 'ambulance')
  assert.ok(ambulance)
  assert.equal(ambulance.destinationNode, hospital.nodeId)
  assert.deepEqual(ambulance.routeRoadIds, snapshot.ambulanceMission.routeRoadIds)
})

test('ambulance reaches its hospital route and clears priority back to adaptive control', () => {
  const engine = makeEngine('FIXED')
  engine.setScenario('AMBULANCE')
  runFor(engine, 0.2)
  let snapshot = engine.getSnapshot()
  const ambulanceId = snapshot.ambulanceId
  assert.ok(ambulanceId)
  assert.ok(snapshot.corridorIntersectionIds.length >= 3, 'the route prepares the next three signalized intersections')
  assert.ok(snapshot.signals.some((signal) => signal.priority), 'emergency priority is assigned on the approach')

  let elapsed = 0
  while (elapsed < 600 && snapshot.emergencyStatus !== 'ARRIVED') {
    runFor(engine, 2)
    elapsed += 2
    snapshot = engine.getSnapshot()
  }
  assert.equal(snapshot.emergencyStatus, 'ARRIVED', 'the ambulance must reach its simulated hospital destination')
  assert.equal(snapshot.ambulanceMission.status, 'ARRIVED')
  assert.equal(snapshot.ambulanceMission.distanceRemainingMeters, 0)
  assert.ok(snapshot.ambulanceMission.durationSeconds > 0)
  assert.ok(snapshot.vehicles.some((vehicle) => vehicle.id === ambulanceId && vehicle.state === 'ARRIVED'))
  assert.ok(snapshot.events.some((event) => event.message.includes('AMBULANCE ARRIVED')))

  runFor(engine, 10)
  snapshot = engine.getSnapshot()
  assert.equal(snapshot.emergencyStatus, 'INACTIVE', 'signal priority clears after the ambulance arrival')
  assert.equal(snapshot.ambulanceMission.status, 'COMPLETED')
  assert.equal(snapshot.signalMode, 'ADAPTIVE', 'normal adaptive control resumes after the corridor clears')
  assert.ok(snapshot.events.some((event) => event.message.includes('Emergency corridor cleared')))
  assert.ok(snapshot.events.some((event) => event.message.includes('EMERGENCY COMPLETE')))
})

test('adaptive control improves the five-trial matched PEAK_HOUR average without changing fixed timing', async (t) => {
  const { compareSignalControl } = await vite.ssrLoadModule('/src/demo/simulationEngine.ts')
  const network = buildDemoNetwork([], DEMO_CENTER)
  const trials = []
  for (const seed of [731, 732, 733, 734, 735]) {
    const result = await compareSignalControl(network, 120, undefined, 'PEAK_HOUR', seed)
    assert.equal(result.simulatedSeconds, 120)
    assert.ok(result.initialVehicleCount >= 30)
    assert.equal(result.initialConditionsMatched, true, 'the paired engines must start with identical vehicles and signals')
    assert.equal(result.demandSchedulesMatched, true, 'both controls must receive identical planned arrivals, origins, destinations, and vehicle types')
    for (const metric of ['averageWait', 'queue', 'flowRatePerMinute', 'vehiclesCompleted', 'throughputPerMinute', 'maximumQueue']) {
      assert.ok(Number.isFinite(result.fixed[metric]), `fixed ${metric} must be measured`)
      assert.ok(Number.isFinite(result.adaptive[metric]), `adaptive ${metric} must be measured`)
    }
    trials.push(result)
    t.diagnostic(`PEAK_HOUR trial seed ${seed}: ${JSON.stringify(result)}`)
    if (!result.vehicleAdmissionsMatched) {
      t.diagnostic(`Physical insertion delayed by occupied origin roads at seed ${seed}: ${JSON.stringify({ admitted: result.admittedVehicleCounts, first: result.firstAdmissionMismatch })}`)
    }
  }

  const mean = (mode, key) => trials.reduce((total, trial) => total + trial[mode][key], 0) / trials.length
  const fixed = Object.fromEntries(['averageWait', 'queue', 'vehiclesCompleted', 'throughputPerMinute', 'flowRatePerMinute', 'maximumQueue'].map((key) => [key, mean('fixed', key)]))
  const adaptive = Object.fromEntries(['averageWait', 'queue', 'vehiclesCompleted', 'throughputPerMinute', 'flowRatePerMinute', 'maximumQueue'].map((key) => [key, mean('adaptive', key)]))
  const improvedObjectives = Number(adaptive.averageWait <= fixed.averageWait)
    + Number(adaptive.queue <= fixed.queue)
    + Number(adaptive.vehiclesCompleted >= fixed.vehiclesCompleted)
  t.diagnostic(`PEAK_HOUR five-trial means: ${JSON.stringify({ fixed, adaptive, improvedObjectives })}`)
  assert.ok(improvedObjectives >= 2, 'adaptive should improve at least two of mean wait, mean queue, and completed-vehicle throughput')
})

test('adaptive controller observes a minimum green and never exceeds maximum green', () => {
  const engine = makeEngine('ADAPTIVE')
  engine.setScenario('PEAK_HOUR')
  runFor(engine, 11.8)
  assert.ok(engine.getSnapshot().signals.every((signal) => signal.stage === 'GREEN'), 'the first phase cannot be cut before minimum green')

  let maximumSeen = 0
  let earlySwitch = false
  let previous = engine.getSnapshot()
  for (let index = 0; index < 500; index += 1) {
    engine.step(0.2)
    const snapshot = engine.getSnapshot()
    for (const signal of snapshot.signals) {
      const debug = snapshot.adaptiveControllers[signal.id]
      if (debug.stage === 'GREEN') maximumSeen = Math.max(maximumSeen, debug.greenElapsedSeconds)
      if (signal.stage === 'YELLOW' && previous.signals.find((entry) => entry.id === signal.id)?.stage === 'GREEN') {
        assert.ok(debug.greenElapsedSeconds >= debug.minimumGreenSeconds - 0.01, `${signal.id} switched only after minimum green`)
        if (debug.greenElapsedSeconds < 17.9) earlySwitch = true
      }
    }
    previous = snapshot
  }
  assert.ok(maximumSeen <= 34.21, `observed green time ${maximumSeen}s must stay within maximum green`)
  assert.ok(earlySwitch, 'clear competing demand can shorten the planned green after the minimum')
  assert.ok(engine.getSnapshot().events.some((event) => event.message.includes('PRIORITY REQUESTED')))
})

test('adaptive demand prioritization follows both north/south and east/west pressure', (t) => {
  const cases = [
    { scenario: 'UNBALANCED_NS', group: 'NS' },
    { scenario: 'UNBALANCED_EW', group: 'EW' },
  ]
  for (const { scenario, group } of cases) {
    const engine = makeEngine('ADAPTIVE')
    engine.setScenario(scenario)
    runFor(engine, 90)
    const snapshot = engine.getSnapshot()
    const signal = snapshot.adaptiveControllers['INTERSECTION 01']
    const expected = group === 'NS' ? signal.northSouth : signal.eastWest
    const other = group === 'NS' ? signal.eastWest : signal.northSouth
    t.diagnostic(`${scenario} controller demand: ${JSON.stringify({ current: signal.currentPhase, expected, other, events: snapshot.events.filter((event) => event.message.includes('PHASE SWITCH')).slice(0, 5) })}`)
    assert.ok(expected.approaching > 0)
    assert.ok(expected.demandScore > other.demandScore, `${scenario} must expose its configured high-demand group in live measurements`)
    assert.ok(snapshot.events.some((event) => event.message.includes(`→ ${group}`)), `${scenario} should serve its high-demand group`)
  }
})

test('adaptive anti-starvation timer stays bounded under peak traffic', () => {
  const engine = makeEngine('ADAPTIVE')
  engine.setScenario('PEAK_HOUR')
  let maximumUnservedTime = 0
  for (let index = 0; index < 700; index += 1) {
    engine.step(0.2)
    const snapshot = engine.getSnapshot()
    for (const controller of Object.values(snapshot.adaptiveControllers)) {
      for (const approach of [controller.northSouth, controller.eastWest]) {
        if (approach.approaching > 0) maximumUnservedTime = Math.max(maximumUnservedTime, approach.timeSinceLastServedSeconds)
      }
    }
  }
  assert.ok(maximumUnservedTime <= 31.51, `unserved approach duration ${maximumUnservedTime}s must remain within starvation limit, evaluation, and safe clearance`)
})

test('controller demand is local to each signal during single and multiple intersection holds', () => {
  const engine = makeEngine('ADAPTIVE')
  engine.setScenario('PEAK_HOUR')
  engine.createCongestion('INTERSECTION 01')
  runFor(engine, 18)
  let snapshot = engine.getSnapshot()
  const singleQueues = Object.values(snapshot.adaptiveControllers).map((controller) => ({
    id: controller.intersectionId,
    queue: controller.northSouth.queue + controller.eastWest.queue,
  }))
  assert.ok(singleQueues[0].queue > singleQueues.at(-1).queue, `single-intersection hold should create a local queue: ${JSON.stringify(singleQueues)}`)

  engine.createCongestion('INTERSECTION 02')
  runFor(engine, 18)
  snapshot = engine.getSnapshot()
  const multipleQueues = Object.values(snapshot.adaptiveControllers).map((controller) => controller.northSouth.queue + controller.eastWest.queue)
  assert.ok(multipleQueues[0] > 0 && multipleQueues[1] > 0, `both held intersections must show measured queues: ${JSON.stringify(multipleQueues)}`)
})

test('reset clears scenario controls and reseeds the simulation', () => {
  const engine = makeEngine()
  const startingVehicles = engine.getSnapshot().totalVehicles
  engine.setTrafficVolume(100)
  engine.setSimulationSpeed(5)
  engine.setWeather('RAIN')
  engine.setTimeOfDay('NIGHT')
  engine.setScenario('AMBULANCE')
  engine.reset('FIXED')
  const snapshot = engine.getSnapshot()
  assert.equal(snapshot.signalMode, 'FIXED')
  assert.equal(snapshot.activeScenario, 'NORMAL')
  assert.equal(snapshot.simulationSpeed, 1)
  assert.equal(snapshot.trafficVolume, 55)
  assert.equal(snapshot.weather, 'CLEAR')
  assert.equal(snapshot.timeOfDay, 'MORNING')
  assert.equal(snapshot.emergencyStatus, 'INACTIVE')
  assert.equal(snapshot.ambulanceId, null)
  assert.equal(snapshot.totalVehicles, startingVehicles)
})
