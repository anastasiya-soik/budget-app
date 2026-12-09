import client from './client'

const transactionsApi = {
  list: async (params = {}) => {
    const cleaned = Object.fromEntries(
      Object.entries(params).filter(([, v]) => v !== '' && v != null)
    )
    const { data } = await client.get('/transactions', { params: cleaned })
    return data
  },

  create: async (body) => {
    const { data } = await client.post('/transactions', body)
    return data
  },

  update: async (id, body) => {
    const { data } = await client.patch(`/transactions/${id}`, body)
    return data
  },

  remove: async (id) => {
    const { data } = await client.delete(`/transactions/${id}`)
    return data
  },

  clearAll: async (params = {}) => {
    const cleaned = Object.fromEntries(
      Object.entries(params).filter(([, v]) => v !== '' && v != null)
    )
    const { data } = await client.delete('/transactions/all', { params: cleaned })
    return data
  },

  importPreview: (file) => {
    const fd = new FormData()
    fd.append('file', file)
    return client.post('/transactions/import/preview', fd).then(r => r.data)
  },
  importConfirm: (file, mapping) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('mapping', JSON.stringify(mapping))
    return client.post('/transactions/import/confirm', fd).then(r => r.data)
  },

  importNewCategories: (file, mapping) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('mapping', JSON.stringify(mapping))
    return client.post('/transactions/import/new-categories', fd).then(r => r.data)
  },

  importPdfPreview: (file) => {
    const fd = new FormData()
    fd.append('file', file)
    return client.post('/transactions/import/pdf-preview', fd).then(r => r.data)
  },

  importPdfConfirm: (file, categoryId) => {
    const fd = new FormData()
    fd.append('file', file)
    if (categoryId) fd.append('category_id', categoryId)
    return client.post('/transactions/import/pdf-confirm', fd).then(r => r.data)
  },
}

export default transactionsApi
