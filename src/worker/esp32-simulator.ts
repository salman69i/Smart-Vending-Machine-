import mqtt, { MqttClient } from 'mqtt';
import { MQTT_TOPICS } from '../lib/shared.js';

export interface SimulatedEsp32Options {
  mqttUrl: string;
  branchCode: string;
  machineCode: string;
  deviceId: string;
  username: string;
  password: string;
  heartbeatIntervalMs?: number;
  dropAckForTesting?: boolean;
  rejectCommandsForTesting?: boolean;
  firmwareVersion?: string;
}

export class SimulatedEsp32Device {
  private client: MqttClient | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private cycleTimer: NodeJS.Timeout | null = null;
  private seenCommands = new Set<string>();
  public state: 'AVAILABLE' | 'RUNNING' | 'PAUSED' | 'OUT_OF_SERVICE' | 'MAINTENANCE_REQUIRED' =
    'AVAILABLE';
  public relayActive = false;
  public eStopTriggered = false;
  public faultCode: string | null = null;
  public dropAckForTesting: boolean;
  public rejectCommandsForTesting: boolean;

  constructor(private readonly opts: SimulatedEsp32Options) {
    this.dropAckForTesting = opts.dropAckForTesting ?? false;
    this.rejectCommandsForTesting = opts.rejectCommandsForTesting ?? false;
  }

  async connect(): Promise<void> {
    const lwtTopic = MQTT_TOPICS.status(this.opts.branchCode, this.opts.machineCode);
    this.client = mqtt.connect(this.opts.mqttUrl, {
      clientId: `${this.opts.deviceId}-sim-${Math.random().toString(16).slice(2, 8)}`,
      username: this.opts.username,
      password: this.opts.password,
      clean: true,
      will: {
        topic: lwtTopic,
        payload: Buffer.from(JSON.stringify({ online: false, state: 'OFFLINE' })),
        qos: 1,
        retain: true,
      },
    });

    await new Promise<void>((resolve, reject) => {
      this.client!.once('connect', () => resolve());
      this.client!.once('error', (err) => reject(err));
    });

    const cmdTopic = MQTT_TOPICS.command(this.opts.branchCode, this.opts.machineCode);
    await new Promise<void>((resolve, reject) => {
      this.client!.subscribe(cmdTopic, { qos: 1 }, (err) => (err ? reject(err) : resolve()));
    });

    this.client.on('message', (topic, message) => {
      if (topic === cmdTopic) {
        this.handleCommand(message.toString('utf8'));
      }
    });

    this.client.publish(lwtTopic, JSON.stringify({ online: true }), { qos: 1, retain: true });
    this.publishHeartbeat();

    const intervalMs = this.opts.heartbeatIntervalMs ?? 10000;
    this.heartbeatTimer = setInterval(() => this.publishHeartbeat(), intervalMs);
  }

  publishHeartbeat() {
    if (!this.client?.connected) return;
    const topic = MQTT_TOPICS.heartbeat(this.opts.branchCode, this.opts.machineCode);
    this.client.publish(
      topic,
      JSON.stringify({
        deviceId: this.opts.deviceId,
        machineCode: this.opts.machineCode,
        firmwareVersion: this.opts.firmwareVersion ?? '1.2.0-sim',
        state: this.state,
        relayActive: this.relayActive,
        doorClosed: true,
        eStopTriggered: this.eStopTriggered,
        faultCode: this.faultCode,
        rssi: -52,
        uptimeSec: Math.floor(process.uptime()),
        ipAddress: '127.0.0.1',
        timestamp: new Date().toISOString(),
      }),
      { qos: 1 }
    );
  }

  private handleCommand(raw: string) {
    let cmd: Record<string, unknown>;
    try {
      cmd = JSON.parse(raw);
    } catch {
      return;
    }

    const commandId = String(cmd.commandId || '');
    const command = String(cmd.command || '');
    const nonce = String(cmd.nonce || '');
    const expiresAt = String(cmd.expiresAt || '');

    if (!commandId || this.seenCommands.has(commandId)) {
      return;
    }
    this.seenCommands.add(commandId);

    const ackTopic = MQTT_TOPICS.ack(this.opts.branchCode, this.opts.machineCode);
    const sendAck = (status: string, reason: string) => {
      if (this.dropAckForTesting) return;
      this.client?.publish(
        ackTopic,
        JSON.stringify({
          commandId,
          machineCode: this.opts.machineCode,
          deviceId: this.opts.deviceId,
          status,
          relayActive: this.relayActive,
          reportedState: this.state,
          reason,
          nonce,
          timestamp: new Date().toISOString(),
        }),
        { qos: 1 }
      );
    };

    if (expiresAt && Date.now() > new Date(expiresAt).getTime()) {
      sendAck('EXPIRED', 'Command expired before simulator processed it');
      return;
    }

    if (this.rejectCommandsForTesting) {
      sendAck('REJECTED', 'Simulator configured to reject command');
      return;
    }

    if (command === 'START') {
      if (this.eStopTriggered || this.faultCode) {
        sendAck('REJECTED', 'Safety interlock fault active');
        return;
      }
      if (this.relayActive) {
        sendAck('REJECTED', 'Cycle already running');
        return;
      }
      const durationSeconds = Number(cmd.durationSeconds || 10);
      this.relayActive = true;
      this.state = 'RUNNING';
      sendAck('EXECUTED', 'Simulated relay energized (test LED ON)');
      this.publishHeartbeat();

      if (this.cycleTimer) clearTimeout(this.cycleTimer);
      this.cycleTimer = setTimeout(() => {
        this.completeCycle();
      }, durationSeconds * 1000);
      return;
    }

    if (command === 'STOP' || command === 'EMERGENCY_STOP') {
      if (this.cycleTimer) clearTimeout(this.cycleTimer);
      this.relayActive = false;
      if (command === 'EMERGENCY_STOP') {
        this.eStopTriggered = true;
        this.faultCode = 'SOFTWARE_ESTOP';
        this.state = 'OUT_OF_SERVICE';
      } else {
        this.state = 'AVAILABLE';
      }
      sendAck('EXECUTED', `Simulated ${command} executed`);
      this.publishHeartbeat();
      return;
    }

    if (command === 'RESET') {
      this.eStopTriggered = false;
      this.faultCode = null;
      this.relayActive = false;
      this.state = 'AVAILABLE';
      sendAck('EXECUTED', 'Simulator reset cleanly');
      this.publishHeartbeat();
      return;
    }

    if (command === 'STATUS_REQUEST') {
      sendAck('EXECUTED', 'Status snapshot');
      this.publishHeartbeat();
    }
  }

  completeCycle() {
    if (this.cycleTimer) clearTimeout(this.cycleTimer);
    this.relayActive = false;
    this.state = 'AVAILABLE';
    const eventTopic = MQTT_TOPICS.event(this.opts.branchCode, this.opts.machineCode);
    this.client?.publish(
      eventTopic,
      JSON.stringify({
        deviceId: this.opts.deviceId,
        machineCode: this.opts.machineCode,
        eventType: 'CYCLE_COMPLETED',
        details: 'Simulated wash cycle completed',
      }),
      { qos: 1 }
    );
    this.publishHeartbeat();
  }

  async disconnect() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.cycleTimer) clearTimeout(this.cycleTimer);
    if (this.client) {
      await new Promise<void>((resolve) => this.client!.end(true, {}, () => resolve()));
    }
  }
}
