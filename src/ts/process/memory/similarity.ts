import { HypaProcesser } from './hypamemory'

export async function rankBySimilarity(source: string, values: string[]): Promise<string[]> {
  const processer = new HypaProcesser()
  await processer.addText(values)
  return processer.similaritySearch(source)
}
