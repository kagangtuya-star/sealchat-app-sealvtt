import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'
import { realpathSync } from 'node:fs'

// Dev Host chat supplies a user but no role. Supply one simulated active role per seat.
const cli = realpathSync(process.argv[2])
const { startDev } = await import(pathToFileURL(resolve(dirname(cli), 'index.mjs')))
const { runtime, http } = await startDev(fileURLToPath(new URL('../', import.meta.url)), { port: Number(process.argv[3] || 5180) })
for (const [user, displayName] of [['alice', '伊芙'], ['bob', '罗安'], ['carol', '莱拉']]) {
  runtime.addIdentity(user, { id: `role-${user}`, displayName })
}
const send = runtime.sendMessage.bind(runtime)
runtime.sendMessage = (client, input) => send(client, { identityId: client.user.identities[0]?.id, ...input })
console.log(http.url)
