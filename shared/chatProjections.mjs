export const chatProjectionBatchSize = 64

export const chatProjections = {
  hypaSummaries: chat => (chat.hypaV3Data?.summaries ?? []).map(summary => summary.text).filter(text => text?.trim()),
  modelBinding: chat => (chat.modelBinding === undefined ? {} : { modelBinding: chat.modelBinding }),
}
