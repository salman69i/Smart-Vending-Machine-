import net from 'node:net';
import { Aedes } from 'aedes';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '../db/index.js';
import { parseMqttTopic } from '../lib/shared.js';
import { workerConfig } from './config.js';

export interface EmbeddedBrokerHandle {
  aedes: Aedes;
  server: net.Server;
  close: () => Promise<void>;
}

/**
 * Starts a pure-Node embedded MQTT broker (Aedes) for local dev and automated tests
 * when Docker/Mosquitto is not running. Enforces device credentials & topic ACLs.
 */
export async function startEmbeddedMqttBroker(
  prisma: PrismaClient,
  port = workerConfig.mqttPort
): Promise<EmbeddedBrokerHandle> {
  const aedes = await Aedes.createBroker();

  aedes.authenticate = (client, username, password, callback) => {
    const passStr = password ? password.toString('utf8') : '';
    if (!username) {
      return callback(Object.assign(new Error('Missing MQTT username'), { returnCode: 4 }), false);
    }

    if (username === workerConfig.mqttBackendUsername) {
      const ok = passStr === workerConfig.mqttBackendPassword;
      if (!ok) {
        return callback(Object.assign(new Error('Invalid backend credentials'), { returnCode: 4 }), false);
      }
      (client as unknown as { isBackend?: boolean }).isBackend = true;
      return callback(null, true);
    }

    prisma.machineDevice
      .findUnique({
        where: { mqttUsername: username },
        include: { machine: { include: { branch: true } } },
      })
      .then(async (device) => {
        if (!device) {
          return callback(Object.assign(new Error('Unknown device'), { returnCode: 4 }), false);
        }
        // Allow dev simulator shortcut ONLY outside production
        const match =
          (await bcrypt.compare(passStr, device.mqttPasswordHash)) ||
          (process.env.NODE_ENV !== 'production' &&
            device.isSimulated &&
            passStr === 'dev-sim-secret-change-in-prod');
        if (!match) {
          return callback(Object.assign(new Error('Bad device password'), { returnCode: 4 }), false);
        }
        (client as unknown as { deviceScope?: { branchCode: string; machineCode: string } }).deviceScope = {
          branchCode: device.machine.branch.code,
          machineCode: device.machine.machineCode,
        };
        return callback(null, true);
      })
      .catch((err) =>
        callback(Object.assign(err as Error, { returnCode: 3 as const }), false)
      );
  };

  aedes.authorizePublish = (client, packet, callback) => {
    const c = client as unknown as {
      isBackend?: boolean;
      deviceScope?: { branchCode: string; machineCode: string };
    } | null;
    if (!c) return callback(new Error('Unauthenticated'));
    if (c.isBackend) return callback(null);
    const parsed = parseMqttTopic(packet.topic);
    if (!parsed || !c.deviceScope) {
      return callback(new Error('Forbidden topic'));
    }
    const allowedChannels = ['status', 'heartbeat', 'ack', 'telemetry', 'event'];
    if (
      parsed.branchCode === c.deviceScope.branchCode &&
      parsed.machineCode === c.deviceScope.machineCode &&
      allowedChannels.includes(parsed.channel)
    ) {
      return callback(null);
    }
    return callback(new Error('Device not authorized to publish to topic'));
  };

  aedes.authorizeSubscribe = (client, sub, callback) => {
    const c = client as unknown as {
      isBackend?: boolean;
      deviceScope?: { branchCode: string; machineCode: string };
    } | null;
    if (!c) return callback(new Error('Unauthenticated'));
    if (c.isBackend) return callback(null, sub);
    const parsed = parseMqttTopic(sub.topic);
    if (
      parsed &&
      c.deviceScope &&
      parsed.branchCode === c.deviceScope.branchCode &&
      parsed.machineCode === c.deviceScope.machineCode &&
      parsed.channel === 'command'
    ) {
      return callback(null, sub);
    }
    return callback(new Error('Device not authorized to subscribe to topic'));
  };

  const server = net.createServer(aedes.handle);
  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  } catch (err) {
    await new Promise<void>((resolve) => aedes.close(() => resolve()));
    throw err;
  }

  return {
    aedes,
    server,
    close: async () => {
      await new Promise<void>((resolve) => aedes.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
