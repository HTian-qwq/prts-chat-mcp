/** Bounded streaming receiver shared by Node and browser cloud clients. */
export async function readResponseBytes(response, maximum, Fault) {
  const declared = Number(response.headers?.get?.('content-length') ?? NaN)
  if (Number.isFinite(declared) && declared > maximum) {
    await response.body?.cancel?.().catch(() => {})
    throw new Fault('RESPONSE_TOO_LARGE', '云端检索响应超过接收上限')
  }
  const reader = response.body?.getReader?.()
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maximum) throw new Fault('RESPONSE_TOO_LARGE', '云端检索响应超过接收上限')
    return bytes
  }
  const chunks = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maximum) {
        await reader.cancel().catch(() => {})
        throw new Fault('RESPONSE_TOO_LARGE', '云端检索响应超过接收上限')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
