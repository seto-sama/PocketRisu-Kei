import { createImageTagService } from '../imageTags.js'

function installImageTagRoutes(app, { authenticated }) {
  const service = createImageTagService()
  app.get('/api/generation/images/tags', authenticated, async (req, res) => {
    const query = req.query.q
    if (typeof query !== 'string' || query.length > 200) {
      res.status(400).json({ error: 'A tag query of at most 200 characters is required' })
      return
    }
    try {
      res.json({ tags: await service.search(query) })
    } catch (error) {
      console.error('[ImageTags]', error)
      res.status(503).json({ error: 'Image tag autocomplete unavailable' })
    }
  })
}

export { installImageTagRoutes }
