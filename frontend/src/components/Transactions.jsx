import { useEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { motion, AnimatePresence } from 'framer-motion'
import { useTranslation } from 'react-i18next'
import transactionsApi from '../api/transactions'
import analyticsApi from '../api/analytics'
import authApi from '../api/auth'
import categoriesApi from '../api/categories'
import recurringApi from '../api/recurring'
import useAuthStore from '../store/authStore'
import { formatMoney, formatDate, today, firstOfMonth, apiError } from '../utils'
import { DateSelect } from './DateSelect'
import { useScrollLock } from '../hooks/useScrollLock'
import { SkeletonTransactions } from './ui/Skeleton'
import { useToast } from '../hooks/useToast'

const overlayStyle = { position: 'fixed', inset: 0, background: 'rgba(13,10,16,0.5)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '16px' }
const cardStyle = { background: 'var(--surface)', border: '0.5px solid var(--border-card)', borderRadius: '16px', padding: '24px', width: '100%', maxWidth: '460px', boxShadow: '0 8px 40px rgba(0,0,0,0.2)', maxHeight: 'calc(100dvh - 48px)', overflowY: 'auto' }
const inputStyle2 = { width: '100%', borderRadius: '10px', padding: '10px 14px', fontSize: '14px', border: '1px solid var(--border-card)', background: 'var(--surface)', color: 'var(--text-primary)', outline: 'none', boxSizing: 'border-box' }

const ImportCsvModal = ({ onClose, onSuccess }) => {
  useScrollLock()
  const { t } = useTranslation()
  const { user } = useAuthStore()
  const currency = user?.currency || 'BYN'
  const [importType, setImportType] = useState(null) // 'csv' | 'pdf' | null
  const [step, setStep] = useState(1)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [mapping, setMapping] = useState({ date_col: 0, amount_col: 1, category_col: null, type_col: null, note_col: null })
  const [newCategories, setNewCategories] = useState([])
  const [categoryOverrides, setCategoryOverrides] = useState({})
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const doneStep = importType === 'pdf' ? 3 : 4
  const fileRef = useRef()
  const [openingValue, setOpeningValue] = useState('')
  const [openingSaved, setOpeningSaved] = useState(false)
  const [openingLoading, setOpeningLoading] = useState(false)

  const handleFileChange = (e) => {
    setFile(e.target.files[0] || null)
    setError('')
  }

  const handlePreview = async () => {
    if (!file) { setError(t('transactions.importSelectFile')); return }
    setLoading(true)
    setError('')
    try {
      const data = importType === 'pdf'
        ? await transactionsApi.importPdfPreview(file)
        : await transactionsApi.importPreview(file)
      setPreview(data)
      if (importType === 'csv' && data.suggested_mapping) {
        setMapping(m => ({
          date_col: data.suggested_mapping.date_col ?? m.date_col,
          amount_col: data.suggested_mapping.amount_col ?? m.amount_col,
          category_col: data.suggested_mapping.category_col ?? m.category_col,
          type_col: data.suggested_mapping.type_col ?? m.type_col,
          note_col: data.suggested_mapping.note_col ?? m.note_col,
        }))
      }
      setStep(2)
    } catch (e) {
      setError(apiError(e))
    } finally {
      setLoading(false)
    }
  }

  const runCsvConfirm = async () => {
    const overrides = Object.keys(categoryOverrides).length ? categoryOverrides : undefined
    const data = await transactionsApi.importConfirm(file, { ...mapping, category_overrides: overrides })
    setResult(data)
    setStep(doneStep)
    onSuccess()
  }

  // For CSV: review step 2 hands off to the new-categories check, which either shows
  // the review list (so the user can retype a category before it's created) or, when
  // there's nothing new to review, imports straight away.
  const handleMappingNext = async () => {
    setLoading(true)
    setError('')
    try {
      const cats = await transactionsApi.importNewCategories(file, mapping)
      if (cats.length > 0) {
        setNewCategories(cats)
        setCategoryOverrides({})
        setStep(3)
      } else {
        await runCsvConfirm()
      }
    } catch (e) {
      setError(apiError(e))
    } finally {
      setLoading(false)
    }
  }

  const handleCategoriesConfirm = async () => {
    setLoading(true)
    setError('')
    try {
      await runCsvConfirm()
    } catch (e) {
      setError(apiError(e))
    } finally {
      setLoading(false)
    }
  }

  const handlePdfConfirm = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await transactionsApi.importPdfConfirm(file, null)
      setResult(data)
      setStep(doneStep)
      onSuccess()
    } catch (e) {
      setError(apiError(e))
    } finally {
      setLoading(false)
    }
  }

  const handleSaveOpening = async () => {
    const cents = Math.round(parseFloat(openingValue || '0') * 100)
    if (isNaN(cents)) return
    setOpeningLoading(true)
    try {
      await authApi.updateMe({ opening_balance_cents: cents })
      setOpeningSaved(true)
      onSuccess()
    } catch (e) {
      // ignore, user can retry
    } finally {
      setOpeningLoading(false)
    }
  }

  const colOptions = (preview?.headers || []).map((h, i) => ({ label: `${i}: ${h}`, value: i }))

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      style={overlayStyle} onClick={onClose}>
      <motion.div initial={{ opacity: 0, scale: 0.95, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.2 }}
        style={cardStyle} onClick={(e) => e.stopPropagation()}>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
          <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
            {!importType ? 'Импорт' :
             step === 1 ? (importType === 'pdf' ? t('transactions.importPdfTitle1') : t('transactions.importTitle1')) :
             step === 2 ? (importType === 'pdf' ? t('transactions.importPdfTitle2') : t('transactions.importTitle2')) :
             (importType === 'csv' && step === 3) ? t('transactions.importCategoriesTitle') :
             t('transactions.importTitle3')}
          </h3>
          <div style={{ display: 'flex', gap: '4px' }}>
            {Array.from({ length: importType === 'pdf' ? 3 : 4 }, (_, i) => i + 1).map(s => (
              <div key={s} style={{ width: '24px', height: '4px', borderRadius: '2px', background: s <= step ? 'var(--amaranth)' : 'var(--border-card)' }} />
            ))}
          </div>
        </div>

        <AnimatePresence mode="wait">
        {step === 1 && !importType && (
          <motion.div key="typeselect" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
              Выберите формат файла для импорта:
            </p>
            <motion.div whileTap={{ scale: 0.96 }} onClick={() => setImportType('csv')}
              style={{ border: '1px solid var(--border-card)', borderRadius: '12px', padding: '16px', cursor: 'pointer', background: 'var(--surface)' }}>
              <div style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '6px' }}>📊 CSV</div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Импортируй таблицу с колонками: дата, сумма, категория</div>
            </motion.div>
            <motion.div whileTap={{ scale: 0.96 }} onClick={() => setImportType('pdf')}
              style={{ border: '1px solid var(--border-card)', borderRadius: '12px', padding: '16px', cursor: 'pointer', background: 'var(--surface)' }}>
              <div style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '6px' }}>📄 PDF</div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>PDF выписка от банка (автоматический парсинг таблиц)</div>
            </motion.div>
            <motion.div whileTap={{ scale: 0.97 }} onClick={onClose}
              style={{ borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 500, textAlign: 'center', cursor: 'pointer', border: '1px solid var(--border-card)', color: 'var(--text-primary)', background: 'var(--surface)', userSelect: 'none' }}>
              {t('transactions.cancel')}
            </motion.div>
          </motion.div>
        )}

        {step === 1 && importType && (
          <motion.div key="step1" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
              {importType === 'pdf' ? t('transactions.importPdfHint') : t('transactions.importHint')}
            </p>
            <div
              style={{ border: '2px dashed var(--border-card)', borderRadius: '12px', padding: '32px 16px', textAlign: 'center', cursor: 'pointer' }}
              onClick={() => fileRef.current?.click()}
            >
              <input ref={fileRef} type="file" accept={importType === 'pdf' ? '.pdf' : '.csv,text/csv'} style={{ display: 'none' }} onChange={handleFileChange} />
              {file
                ? <span style={{ fontSize: '13px', color: 'var(--text-primary)', fontWeight: 500 }}>{file.name}</span>
                : <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>{importType === 'pdf' ? t('transactions.importPdfChoose') : t('transactions.importChoose')}</span>
              }
            </div>
            {error && <div style={{ background: 'rgba(229,43,80,0.08)', border: '1px solid rgba(229,43,80,0.2)', color: '#E52B50', fontSize: '13px', borderRadius: '10px', padding: '10px 14px' }}>{error}</div>}
            <div style={{ display: 'flex', gap: '10px' }}>
              <motion.div whileTap={{ scale: 0.97 }} onClick={() => { setImportType(null); setFile(null); setError('') }}
                style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 500, textAlign: 'center', cursor: 'pointer', border: '1px solid var(--border-card)', color: 'var(--text-primary)', background: 'var(--surface)', userSelect: 'none' }}>
                {t('transactions.back')}
              </motion.div>
              <motion.div whileTap={{ scale: 0.97 }} onClick={loading ? undefined : handlePreview}
                style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 600, textAlign: 'center', cursor: loading ? 'not-allowed' : 'pointer', background: 'var(--amaranth-btn)', color: 'white', opacity: loading ? 0.7 : 1, userSelect: 'none' }}>
                {loading ? t('transactions.loading') : t('transactions.next')}
              </motion.div>
            </div>
          </motion.div>
        )}

        {step === 2 && preview && (
          <motion.div key="step2" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
              {importType === 'pdf' ? t('transactions.importPdfFound', { count: preview.transactions?.length || 0 }) : t('transactions.importFound', { count: preview.total_rows })}
            </p>
            {importType === 'csv' && [
              { label: t('transactions.importDateCol'), key: 'date_col', required: true },
              { label: t('transactions.importAmountCol'), key: 'amount_col', required: true },
              { label: t('transactions.importCategoryCol'), key: 'category_col', required: false },
              { label: t('transactions.importTypeCol'), key: 'type_col', required: false },
              { label: t('transactions.importNoteCol'), key: 'note_col', required: false },
            ].map(({ label, key, required }) => (
              <div key={key}>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '6px' }}>{label}</label>
                <select
                  value={mapping[key] === null ? '' : mapping[key]}
                  onChange={(e) => setMapping(m => ({ ...m, [key]: e.target.value === '' ? null : parseInt(e.target.value, 10) }))}
                  style={inputStyle2}
                >
                  {!required && <option value="">{t('transactions.importSkip')}</option>}
                  {colOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
            ))}
            {(importType === 'csv' ? preview.rows?.length : preview.transactions?.length) > 0 && (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse', color: 'var(--text-secondary)' }}>
                  <thead>
                    <tr>
                      {importType === 'csv' ? preview.headers.map((h, i) => <th key={i} style={{ padding: '4px 8px', borderBottom: '1px solid var(--border-card)', textAlign: 'left', whiteSpace: 'nowrap' }}>{h}</th>) :
                      <>
                        <th style={{ padding: '4px 8px', borderBottom: '1px solid var(--border-card)', textAlign: 'left', whiteSpace: 'nowrap' }}>Дата</th>
                        <th style={{ padding: '4px 8px', borderBottom: '1px solid var(--border-card)', textAlign: 'right', whiteSpace: 'nowrap' }}>Сумма</th>
                        <th style={{ padding: '4px 8px', borderBottom: '1px solid var(--border-card)', textAlign: 'left', whiteSpace: 'nowrap' }}>Описание</th>
                      </>
                      }
                    </tr>
                  </thead>
                  <tbody>
                    {importType === 'csv' ?
                      preview.rows.slice(0, 3).map((row, ri) => (
                        <tr key={ri}>{row.map((cell, ci) => <td key={ci} style={{ padding: '4px 8px', borderBottom: '1px solid var(--tx-border)', whiteSpace: 'nowrap', maxWidth: '100px', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cell}</td>)}</tr>
                      )) :
                      preview.transactions.slice(0, 5).map((tx, i) => (
                        <tr key={i}>
                          <td style={{ padding: '4px 8px', borderBottom: '1px solid var(--tx-border)', whiteSpace: 'nowrap' }}>{tx.date}</td>
                          <td style={{ padding: '4px 8px', borderBottom: '1px solid var(--tx-border)', textAlign: 'right', whiteSpace: 'nowrap' }}>{tx.amount.toFixed(2)}</td>
                          <td style={{ padding: '4px 8px', borderBottom: '1px solid var(--tx-border)', whiteSpace: 'nowrap', maxWidth: '100px', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tx.description}</td>
                        </tr>
                      ))
                    }
                  </tbody>
                </table>
              </div>
            )}
            {error && <div style={{ background: 'rgba(229,43,80,0.08)', border: '1px solid rgba(229,43,80,0.2)', color: '#E52B50', fontSize: '13px', borderRadius: '10px', padding: '10px 14px' }}>{error}</div>}
            <div style={{ display: 'flex', gap: '10px' }}>
              <motion.div whileTap={{ scale: 0.97 }} onClick={() => { setStep(1); setError('') }}
                style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 500, textAlign: 'center', cursor: 'pointer', border: '1px solid var(--border-card)', color: 'var(--text-primary)', background: 'var(--surface)', userSelect: 'none' }}>
                {t('transactions.back')}
              </motion.div>
              <motion.div whileTap={{ scale: 0.97 }} onClick={loading ? undefined : (importType === 'csv' ? handleMappingNext : handlePdfConfirm)}
                style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 600, textAlign: 'center', cursor: loading ? 'not-allowed' : 'pointer', background: 'var(--amaranth-btn)', color: 'white', opacity: loading ? 0.7 : 1, userSelect: 'none' }}>
                {loading ? t('transactions.importing') : (importType === 'csv' ? t('transactions.next') : t('transactions.import'))}
              </motion.div>
            </div>
          </motion.div>
        )}

        {step === 3 && importType === 'csv' && (
          <motion.div key="step2b" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
              {t('transactions.importCategoriesHint')}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '260px', overflowY: 'auto' }}>
              {newCategories.map((c) => {
                const key = `${c.name.toLowerCase()}|${c.type}`
                const current = categoryOverrides[key] || c.type
                return (
                  <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '8px 10px', border: '1px solid var(--border-card)', borderRadius: '10px' }}>
                    <span style={{ fontSize: '13px', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                    <select
                      value={current}
                      onChange={(e) => {
                        const val = e.target.value
                        setCategoryOverrides(o => {
                          const next = { ...o }
                          if (val === c.type) delete next[key]
                          else next[key] = val
                          return next
                        })
                      }}
                      style={{ ...inputStyle2, width: 'auto', padding: '6px 10px' }}
                    >
                      <option value="expense">{t('transactions.expense')}</option>
                      <option value="income">{t('transactions.income')}</option>
                    </select>
                  </div>
                )
              })}
            </div>
            {error && <div style={{ background: 'rgba(229,43,80,0.08)', border: '1px solid rgba(229,43,80,0.2)', color: '#E52B50', fontSize: '13px', borderRadius: '10px', padding: '10px 14px' }}>{error}</div>}
            <div style={{ display: 'flex', gap: '10px' }}>
              <motion.div whileTap={{ scale: 0.97 }} onClick={() => { setStep(2); setError('') }}
                style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 500, textAlign: 'center', cursor: 'pointer', border: '1px solid var(--border-card)', color: 'var(--text-primary)', background: 'var(--surface)', userSelect: 'none' }}>
                {t('transactions.back')}
              </motion.div>
              <motion.div whileTap={{ scale: 0.97 }} onClick={loading ? undefined : handleCategoriesConfirm}
                style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 600, textAlign: 'center', cursor: loading ? 'not-allowed' : 'pointer', background: 'var(--amaranth-btn)', color: 'white', opacity: loading ? 0.7 : 1, userSelect: 'none' }}>
                {loading ? t('transactions.importing') : t('transactions.import')}
              </motion.div>
            </div>
          </motion.div>
        )}

        {step === doneStep && result && (
          <motion.div key="step3" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}
            style={{ display: 'flex', flexDirection: 'column', gap: '16px', textAlign: 'center' }}>
            <div style={{ fontSize: '36px' }}>✓</div>
            <p style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>{t('transactions.importDone')}</p>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}>
              {t('transactions.importStats', { created: result.created, skipped: result.skipped })}
            </p>
            {result.categories_failed > 0 && (
              <p style={{ fontSize: '12px', color: '#E52B50', margin: 0 }}>
                {t('transactions.importCategoriesFailed', { count: result.categories_failed })}
              </p>
            )}

            {/* Opening balance prompt */}
            <div style={{ background: 'var(--bg)', border: '1px solid var(--border-card)', borderRadius: '12px', padding: '16px', textAlign: 'left' }}>
              <p style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)', margin: '0 0 4px' }}>
                💡 {t('transactions.importOpeningTitle')}
              </p>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '0 0 12px' }}>
                {t('transactions.importOpeningHint')}
              </p>
              {openingSaved ? (
                <p style={{ fontSize: '13px', color: '#10b981', fontWeight: 600, margin: 0 }}>✓ {t('transactions.importOpeningSaved')}</p>
              ) : (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <div style={{ position: 'relative', flex: 1 }}>
                    <input
                      type="number"
                      placeholder="0.00"
                      value={openingValue}
                      onChange={e => setOpeningValue(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleSaveOpening()}
                      style={{ ...inputStyle2, paddingRight: '44px' }}
                    />
                    <span style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', fontSize: '12px', color: 'var(--text-muted)', pointerEvents: 'none' }}>{currency}</span>
                  </div>
                  <motion.div whileTap={{ scale: 0.97 }} onClick={openingLoading ? undefined : handleSaveOpening}
                    style={{ borderRadius: '10px', padding: '10px 14px', fontSize: '13px', fontWeight: 600, cursor: openingLoading ? 'not-allowed' : 'pointer', background: 'var(--amaranth-btn)', color: 'white', whiteSpace: 'nowrap', opacity: openingLoading ? 0.7 : 1, userSelect: 'none' }}>
                    {openingLoading ? '…' : t('transactions.importOpeningSave')}
                  </motion.div>
                </div>
              )}
            </div>

            <motion.div whileTap={{ scale: 0.97 }} onClick={onClose}
              style={{ borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 600, textAlign: 'center', cursor: 'pointer', background: openingSaved ? 'var(--amaranth-btn)' : 'var(--surface)', border: openingSaved ? 'none' : '1px solid var(--border-card)', color: openingSaved ? 'white' : 'var(--text-primary)', userSelect: 'none' }}>
              {t('transactions.close')}
            </motion.div>
          </motion.div>
        )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  )
}

const RecurringModal = ({ onClose, onSuccess }) => {
  useScrollLock()
  const { t } = useTranslation()
  const [amount, setAmount] = useState('')
  const [frequency, setFrequency] = useState('monthly')
  const [startDate, setStartDate] = useState(today())
  const [note, setNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleSave = async () => {
    const amountCents = Math.round(parseFloat(amount) * 100)
    if (!amountCents || amountCents <= 0 || !startDate) {
      setError(t('transactions.recurringError'))
      return
    }
    setLoading(true)
    setError('')
    try {
      await recurringApi.create({ amount_cents: amountCents, frequency, start_date: startDate, note: note.trim() || null })
      onSuccess()
      onClose()
    } catch (e) {
      setError(apiError(e))
    } finally {
      setLoading(false)
    }
  }

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      style={overlayStyle} onClick={onClose}>
      <motion.div initial={{ opacity: 0, scale: 0.95, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.2 }}
        style={{ ...cardStyle, maxWidth: '380px' }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)', marginTop: 0, marginBottom: '20px' }}>{t('transactions.recurringNew')}</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '6px' }}>{t('transactions.amount')}</label>
            <input type="number" step="0.01" min="0.01" value={amount} onChange={e => setAmount(e.target.value)} style={inputStyle2} placeholder="0.00" autoFocus />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '6px' }}>{t('transactions.frequency')}</label>
            <select value={frequency} onChange={e => setFrequency(e.target.value)} style={inputStyle2}>
              <option value="weekly">{t('transactions.weekly')}</option>
              <option value="monthly">{t('transactions.monthly')}</option>
              <option value="yearly">{t('transactions.yearly')}</option>
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '6px' }}>{t('transactions.startDate')}</label>
            <DateSelect value={startDate} onChange={setStartDate} />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '6px' }}>{t('transactions.note')} <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>({t('transactions.optional')})</span></label>
            <input type="text" value={note} onChange={e => setNote(e.target.value)} style={inputStyle2} maxLength={500} />
          </div>
          {error && <div style={{ background: 'rgba(229,43,80,0.08)', border: '1px solid rgba(229,43,80,0.2)', color: '#E52B50', fontSize: '13px', borderRadius: '10px', padding: '10px 14px' }}>{error}</div>}
        </div>
        <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
          <motion.div whileTap={{ scale: 0.97 }} onClick={onClose}
            style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 500, textAlign: 'center', cursor: 'pointer', border: '1px solid var(--border-card)', color: 'var(--text-primary)', background: 'var(--surface)', userSelect: 'none' }}>
            {t('transactions.cancel')}
          </motion.div>
          <motion.div whileTap={{ scale: 0.97 }} onClick={loading ? undefined : handleSave}
            style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 600, textAlign: 'center', cursor: loading ? 'not-allowed' : 'pointer', background: 'var(--amaranth-btn)', color: 'white', opacity: loading ? 0.7 : 1, userSelect: 'none' }}>
            {loading ? t('transactions.saving') : t('transactions.save')}
          </motion.div>
        </div>
      </motion.div>
    </motion.div>
  )
}

const CAT_COLORS = ['#E52B50', '#64A0FF', '#AA40FF', '#10b981', '#E8A020', '#2060D0', '#059669', '#F97316']

const TransactionModal = ({ transaction, categories, onSave, onClose, loading, error, initialType }) => {
  useScrollLock()
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const defaultCat = transaction?.category_id
    || (initialType ? (categories.find((c) => c.type === initialType)?.id || '') : '')
  const [amount, setAmount] = useState(transaction ? (transaction.amount_cents / 100).toFixed(2) : '')
  const [categoryId, setCategoryId] = useState(defaultCat)
  const [txDate, setTxDate] = useState(transaction?.tx_date || today())
  const [note, setNote] = useState(transaction?.note || '')
  const [localError, setLocalError] = useState('')
  const [showNewCat, setShowNewCat] = useState(false)
  const [newCatName, setNewCatName] = useState('')
  const [newCatType, setNewCatType] = useState(initialType || 'expense')
  const [newCatColor, setNewCatColor] = useState(CAT_COLORS[0])
  const [newCatError, setNewCatError] = useState('')

  const createCatMutation = useMutation({
    mutationFn: (data) => categoriesApi.create(data),
    onSuccess: (newCat) => {
      queryClient.invalidateQueries({ queryKey: ['categories'] })
      setCategoryId(newCat.id)
      setShowNewCat(false)
      setNewCatName('')
      setNewCatError('')
    },
    onError: (err) => setNewCatError(apiError(err)),
  })

  const handleCreateCat = () => {
    if (!newCatName.trim()) { setNewCatError(t('categories.nameRequired')); return }
    createCatMutation.mutate({ name: newCatName.trim(), color: newCatColor, type: newCatType })
  }

  const handleSave = () => {
    const amountCents = Math.round(parseFloat(amount) * 100)
    if (!amountCents || amountCents <= 0 || !txDate) {
      setLocalError(t('transactions.fillRequired'))
      return
    }
    if (!categoryId) {
      setLocalError(t('transactions.selectCategory'))
      return
    }
    setLocalError('')
    onSave({ amount_cents: amountCents, category_id: categoryId || null, tx_date: txDate, note: note.trim() || null })
  }

  const inputStyle = { width: '100%', borderRadius: '10px', padding: '10px 14px', fontSize: '14px', border: '1px solid var(--border-card)', background: 'var(--surface)', color: 'var(--text-primary)', outline: 'none', boxSizing: 'border-box' }

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(13,10,16,0.5)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '16px' }}
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.2 }}
        style={{ background: 'var(--surface)', border: '0.5px solid var(--border-card)', borderRadius: '16px', padding: '24px', width: '100%', maxWidth: '420px', boxShadow: '0 8px 40px rgba(0,0,0,0.2)', maxHeight: 'calc(100dvh - 48px)', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-primary)', marginTop: 0, marginBottom: '20px' }}>
          {transaction ? t('transactions.editTitle') : t('transactions.newTitle')}
        </h3>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '6px' }}>{t('transactions.amount')}</label>
            <input type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} style={inputStyle} placeholder="0.00" autoFocus />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <label style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}>{t('transactions.category')}</label>
              {!showNewCat && (
                <button onClick={() => setShowNewCat(true)} style={{ fontSize: '12px', color: 'var(--amaranth)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500, padding: 0 }}>
                  + {t('transactions.newCategory')}
                </button>
              )}
            </div>
            {showNewCat ? (
              <div style={{ background: 'var(--bg)', borderRadius: '10px', padding: '12px', border: '1px solid var(--border-card)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <input type="text" value={newCatName} onChange={e => setNewCatName(e.target.value)} placeholder={t('categories.namePlaceholder')} style={inputStyle} autoFocus maxLength={50} />
                <div style={{ display: 'flex', gap: '6px' }}>
                  {['expense', 'income'].map(tp => (
                    <button key={tp} onClick={() => setNewCatType(tp)} style={{ flex: 1, padding: '6px', borderRadius: '8px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', border: 'none', background: newCatType === tp ? (tp === 'expense' ? 'rgba(229,43,80,0.12)' : 'rgba(16,185,129,0.12)') : 'var(--surface)', color: newCatType === tp ? (tp === 'expense' ? '#E52B50' : '#059669') : 'var(--text-muted)' }}>
                      {tp === 'expense' ? t('transactions.expense') : t('transactions.income')}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {CAT_COLORS.map(c => (
                    <div key={c} onClick={() => setNewCatColor(c)} style={{ width: '24px', height: '24px', borderRadius: '50%', background: c, cursor: 'pointer', outline: newCatColor === c ? `3px solid ${c}` : 'none', outlineOffset: '2px', flexShrink: 0 }} />
                  ))}
                </div>
                {newCatError && <p style={{ fontSize: '12px', color: '#E52B50', margin: 0 }}>{newCatError}</p>}
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button onClick={() => { setShowNewCat(false); setNewCatName(''); setNewCatError('') }} style={{ flex: 1, padding: '8px', borderRadius: '8px', fontSize: '13px', border: '1px solid var(--border-card)', background: 'var(--surface)', color: 'var(--text-primary)', cursor: 'pointer' }}>
                    {t('transactions.cancel')}
                  </button>
                  <button onClick={handleCreateCat} disabled={createCatMutation.isPending} style={{ flex: 1, padding: '8px', borderRadius: '8px', fontSize: '13px', fontWeight: 600, border: 'none', background: 'var(--amaranth-btn)', color: 'white', cursor: 'pointer', opacity: createCatMutation.isPending ? 0.7 : 1 }}>
                    {createCatMutation.isPending ? '…' : t('transactions.save')}
                  </button>
                </div>
              </div>
            ) : categories.length === 0 ? (
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', background: 'var(--bg)', border: '1px solid var(--border-card)', borderRadius: '10px', padding: '10px 14px' }}>
                {t('transactions.noCategoriesHint')}
              </div>
            ) : (
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} style={{ ...inputStyle }}>
                <option value="">{t('transactions.allCategories')}</option>
                <optgroup label={t('transactions.expense')}>
                  {categories.filter((c) => c.type === 'expense').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </optgroup>
                <optgroup label={t('transactions.income')}>
                  {categories.filter((c) => c.type === 'income').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </optgroup>
              </select>
            )}
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '6px' }}>{t('transactions.date')}</label>
            <DateSelect value={txDate} onChange={setTxDate} />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '6px' }}>
              {t('transactions.note')} <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>({t('transactions.optional')})</span>
            </label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} style={{ ...inputStyle, resize: 'none' }} rows={2} placeholder={t('transactions.notePlaceholder')} maxLength={500} />
          </div>

          {(localError || error) && <div style={{ background: 'rgba(229,43,80,0.08)', border: '1px solid rgba(229,43,80,0.2)', color: '#E52B50', fontSize: '13px', borderRadius: '10px', padding: '10px 14px' }}>{localError || error}</div>}
        </div>

        <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
          <motion.div whileTap={{ scale: 0.97 }} onClick={onClose}
            style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 500, textAlign: 'center', cursor: 'pointer', border: '1px solid var(--border-card)', color: 'var(--text-primary)', background: 'var(--surface)', userSelect: 'none' }}
          >{t('transactions.cancel')}</motion.div>
          <motion.div whileTap={{ scale: 0.97 }} onClick={loading ? undefined : handleSave}
            style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 600, textAlign: 'center', cursor: loading ? 'not-allowed' : 'pointer', background: 'var(--amaranth-btn)', color: 'white', opacity: loading ? 0.7 : 1, userSelect: 'none' }}
          >{loading ? t('transactions.saving') : t('transactions.save')}</motion.div>
        </div>
      </motion.div>
    </motion.div>
  )
}

const rowVariants = {
  hidden: { opacity: 0, x: -8 },
  visible: (i) => ({ opacity: 1, x: 0, transition: { duration: 0.22, delay: Math.min(i * 0.04, 0.4) } }),
}

const Transactions = ({ quickAdd, onQuickAddConsumed }) => {
  const { user } = useAuthStore()
  const { t } = useTranslation()
  const currency = user?.currency || 'USD'
  const showToast = useToast()

  const [filters, setFilters] = useState({ date_from: firstOfMonth(), date_to: today(), category_id: '', type: '', search: '' })
  const [modal, setModal] = useState(null)
  const [mutError, setMutError] = useState('')
  const [showImport, setShowImport] = useState(false)
  const [showRecurringModal, setShowRecurringModal] = useState(false)
  const [pendingDeleteId, setPendingDeleteId] = useState(null)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const [clearMode, setClearMode] = useState('all')
  const [clearFrom, setClearFrom] = useState(firstOfMonth())
  const [clearTo, setClearTo] = useState(today())
  const [showBreakdown, setShowBreakdown] = useState(false)

  // Open the add-transaction modal automatically when triggered from Overview quick-add
  useEffect(() => {
    if (quickAdd) {
      setMutError('')
      setModal({ tx: null, type: quickAdd })
      onQuickAddConsumed?.()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickAdd])

  const { data: categories = [] } = useQuery({ queryKey: ['categories'], queryFn: categoriesApi.list })
  const categoryMap = Object.fromEntries(categories.map((c) => [c.id, c]))

  const { data: recurringList = [] } = useQuery({ queryKey: ['recurring'], queryFn: recurringApi.list })
  const queryClient = useQueryClient()
  const deleteRecurringMutation = useMutation({ mutationFn: recurringApi.remove, onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recurring'] }) })
  const toggleRecurringMutation = useMutation({ mutationFn: ({ id, is_active }) => recurringApi.update(id, { is_active }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['recurring'] }) })

  const openClearConfirm = () => {
    setClearMode('all')
    setClearFrom(filters.date_from)
    setClearTo(filters.date_to)
    setShowClearConfirm(true)
  }

  const { data, isLoading, isFetchingNextPage, fetchNextPage, hasNextPage } = useInfiniteQuery({
    queryKey: ['transactions', filters],
    queryFn: ({ pageParam }) => transactionsApi.list({
      ...filters,
      search: filters.search.length >= 3 ? filters.search : undefined,
      cursor: pageParam,
      limit: 50,
    }),
    initialPageParam: undefined,
    getNextPageParam: (lastPage) => lastPage.next_cursor || undefined,
  })

  const allItems = data?.pages.flatMap((p) => p.items) || []
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['transactions'] })

  const { data: filterSummary } = useQuery({
    queryKey: ['filter-summary', filters],
    queryFn: () => analyticsApi.filterSummary({
      date_from: filters.date_from || undefined,
      date_to: filters.date_to || undefined,
      category_id: filters.category_id || undefined,
      type: filters.type || undefined,
      search: filters.search.length >= 3 ? filters.search : undefined,
    }),
  })

  const { data: breakdownData } = useQuery({
    queryKey: ['filter-breakdown', filters],
    queryFn: () => analyticsApi.filterBreakdown({
      date_from: filters.date_from || undefined,
      date_to: filters.date_to || undefined,
      category_id: filters.category_id || undefined,
      type: filters.type || undefined,
      search: filters.search.length >= 3 ? filters.search : undefined,
    }),
    enabled: showBreakdown,
  })

  const handleImportSuccess = () => {
    queryClient.invalidateQueries({ queryKey: ['transactions'] })
    queryClient.invalidateQueries({ queryKey: ['categories'] })
    queryClient.invalidateQueries({ queryKey: ['analytics'] })
    const yearAgo = new Date()
    yearAgo.setFullYear(yearAgo.getFullYear() - 1)
    const yearAgoStr = yearAgo.toISOString().slice(0, 10)
    setFilters({ date_from: yearAgoStr, date_to: today(), category_id: '', type: '', search: '' })
  }

  const createMutation = useMutation({ mutationFn: transactionsApi.create, onSuccess: () => { invalidate(); setModal(null); setMutError(''); showToast(t('transactions.toastSaved')) }, onError: (err) => setMutError(apiError(err)) })
  const updateMutation = useMutation({ mutationFn: ({ id, data: body }) => transactionsApi.update(id, body), onSuccess: () => { invalidate(); setModal(null); setMutError(''); showToast(t('transactions.toastSaved')) }, onError: (err) => setMutError(apiError(err)) })
  const deleteMutation = useMutation({ mutationFn: transactionsApi.remove, onSuccess: () => { invalidate(); showToast(t('transactions.toastDeleted')) } })
  const clearAllMutation = useMutation({
    mutationFn: (params) => transactionsApi.clearAll(params),
    onSuccess: (_, params) => {
      if (params && (params.date_from || params.date_to)) {
        invalidate()
        queryClient.invalidateQueries({ queryKey: ['analytics'] })
        queryClient.invalidateQueries({ queryKey: ['filter-summary'] })
      } else {
        handleImportSuccess()
      }
      setShowClearConfirm(false)
      showToast(t('transactions.clearAllDone'))
    },
  })

  const handleSave = (formData) => {
    if (modal?.tx) updateMutation.mutate({ id: modal.tx.id, data: formData })
    else createMutation.mutate(formData)
  }

  const isMutating = createMutation.isPending || updateMutation.isPending

  const inputStyle = { width: '100%', borderRadius: '8px', padding: '8px 12px', fontSize: '13px', border: '1px solid var(--border-card)', background: 'var(--surface)', color: 'var(--text-primary)', outline: 'none', boxSizing: 'border-box' }
  const iconBtn = { width: '28px', height: '28px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: 'var(--text-muted)', background: 'transparent', border: 'none', padding: 0 }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
        <h2 style={{ fontSize: '17px', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>{t('transactions.title')}</h2>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <motion.div whileTap={{ scale: 0.96 }}
            onClick={() => openClearConfirm()}
            style={{ display: 'flex', alignItems: 'center', gap: '5px', background: 'transparent', border: '0.5px solid rgba(229,43,80,0.3)', color: '#E52B50', fontSize: '13px', fontWeight: 500, padding: '8px 12px', borderRadius: '10px', cursor: 'pointer', userSelect: 'none' }}
          >
            <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
            {t('transactions.clearAll')}
          </motion.div>
          <motion.div whileTap={{ scale: 0.96 }}
            onClick={() => setShowImport(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '5px', background: 'var(--surface)', border: '0.5px solid var(--border-card)', color: 'var(--text-secondary)', fontSize: '13px', fontWeight: 500, padding: '8px 12px', borderRadius: '10px', cursor: 'pointer', userSelect: 'none' }}
          >
            <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v12m-4-4l4 4 4-4M4 20h16" /></svg>
            {t('transactions.import')}
          </motion.div>
          <motion.div whileTap={{ scale: 0.96 }} onClick={() => { setMutError(''); setModal({ tx: null }) }}
            style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'var(--amaranth-btn)', color: 'white', fontSize: '13px', fontWeight: 500, padding: '8px 14px', borderRadius: '10px', cursor: 'pointer', userSelect: 'none' }}
          >
            <span style={{ fontSize: '16px', lineHeight: 1 }}>+</span> {t('transactions.add')}
          </motion.div>
        </div>
      </div>

      {/* Filters */}
      <div style={{ background: 'var(--surface)', border: '0.5px solid var(--border-card)', borderRadius: '14px', padding: '14px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }} className="sm:grid-cols-4">
          {[
            { label: t('transactions.from'), key: 'date_from' },
            { label: t('transactions.to'), key: 'date_to' },
          ].map(({ label, key }) => (
            <div key={key}>
              <label style={{ display: 'block', fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>{label}</label>
              <DateSelect value={filters[key]} onChange={(v) => setFilters((f) => ({ ...f, [key]: v }))} style={{ padding: '6px 3px', fontSize: '12px' }} />
            </div>
          ))}
          <div>
            <label style={{ display: 'block', fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>{t('transactions.category')}</label>
            <select value={filters.category_id} onChange={(e) => setFilters((f) => ({ ...f, category_id: e.target.value }))} style={inputStyle}>
              <option value="">{t('transactions.allCategories')}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>{t('transactions.type')}</label>
            <select value={filters.type} onChange={(e) => setFilters((f) => ({ ...f, type: e.target.value }))} style={inputStyle}>
              <option value="">{t('transactions.allTypes')}</option>
              <option value="expense">{t('transactions.expense')}</option>
              <option value="income">{t('transactions.income')}</option>
            </select>
          </div>
        </div>
        <div style={{ marginTop: '10px', position: 'relative' }}>
          <input
            type="text"
            value={filters.search}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
            style={{ ...inputStyle, paddingLeft: '36px' }}
            placeholder={`${t('transactions.search')} — ${t('transactions.searchHint')}`}
          />
          <svg
            style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
            width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="var(--text-muted)" strokeWidth="2"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
          </svg>
          {filters.search.length > 0 && filters.search.length < 3 && (
            <span style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', fontSize: '11px', color: 'var(--text-muted)' }}>
              {t('transactions.searchHint')}
            </span>
          )}
        </div>
      </div>

      {filterSummary && (filterSummary.income_cents > 0 || filterSummary.expense_cents > 0) && (
        <div style={{ background: 'var(--surface)', border: '0.5px solid var(--border-card)', borderRadius: '12px', overflow: 'hidden' }}>
          <div
            style={{ display: 'flex', gap: '12px', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', cursor: 'pointer', userSelect: 'none' }}
            onClick={() => setShowBreakdown(v => !v)}
          >
            <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'center' }}>
              {filterSummary.income_cents > 0 && (
                <span style={{ color: '#10b981', fontWeight: 600, fontSize: '13px' }}>⬆ +{formatMoney(filterSummary.income_cents, currency)}</span>
              )}
              {filterSummary.expense_cents > 0 && (
                <span style={{ color: 'var(--amaranth)', fontWeight: 600, fontSize: '13px' }}>⬇ −{formatMoney(filterSummary.expense_cents, currency)}</span>
              )}
              {filterSummary.income_cents > 0 && filterSummary.expense_cents > 0 && (
                <span style={{ color: filterSummary.balance_cents >= 0 ? '#10b981' : 'var(--amaranth)', fontWeight: 600, fontSize: '13px' }}>
                  = {filterSummary.balance_cents >= 0 ? '+' : '−'}{formatMoney(Math.abs(filterSummary.balance_cents), currency)}
                </span>
              )}
            </div>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
              {showBreakdown ? '▲' : '▼ по категориям'}
            </span>
          </div>

          {showBreakdown && breakdownData?.items?.length > 0 && (
            <div style={{ borderTop: '0.5px solid var(--border-card)', padding: '8px 0' }}>
              {breakdownData.items.map(item => {
                const total = filterSummary.expense_cents + filterSummary.income_cents || 1
                const pct = Math.round((item.total_cents / total) * 100)
                return (
                  <div key={item.category_id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 14px' }}>
                    <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: item.color || '#808080', flexShrink: 0 }} />
                    <span style={{ flex: 1, fontSize: '13px', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                    <span style={{ fontSize: '12px', color: 'var(--text-muted)', marginRight: '4px' }}>{pct}%</span>
                    <span style={{ fontSize: '13px', fontWeight: 600, color: item.type === 'income' ? '#10b981' : 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                      {item.type === 'income' ? '+' : '−'}{formatMoney(item.total_cents, currency)}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {isLoading ? (
        <SkeletonTransactions />
      ) : allItems.length === 0 ? (
        <div style={{ padding: '48px 24px', textAlign: 'center', background: 'var(--surface)', border: '0.5px solid var(--border-card)', borderRadius: '14px' }}>
          <div style={{ fontSize: '48px', marginBottom: '12px' }}>💸</div>
          <p style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)', margin: '0 0 4px' }}>{t('transactions.noFound')}</p>
          <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '0 0 16px' }}>{t('transactions.noFoundHint')}</p>
          <motion.div whileTap={{ scale: 0.97 }} onClick={() => { setMutError(''); setModal({ tx: null }) }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'var(--amaranth-btn)', color: 'white', fontSize: '13px', fontWeight: 600, padding: '10px 18px', borderRadius: '10px', cursor: 'pointer', userSelect: 'none' }}
          >
            <span style={{ fontSize: '15px', lineHeight: 1 }}>+</span> {t('transactions.add')}
          </motion.div>
        </div>
      ) : (
        <div style={{ background: 'var(--surface)', border: '0.5px solid var(--border-card)', borderRadius: '14px', overflow: 'hidden' }}>
          <AnimatePresence initial={false}>
          {allItems.map((tx, i) => {
            const cat = categoryMap[tx.category_id]
            const isExpense = cat?.type === 'expense'
            return (
              <motion.div
                key={tx.id}
                custom={i}
                variants={rowVariants}
                initial="hidden"
                animate="visible"
                exit={{ opacity: 0, height: 0, overflow: 'hidden', transition: { duration: 0.2 } }}
                style={{
                  display: 'flex', alignItems: 'center', gap: '12px',
                  padding: '12px 16px',
                  borderTop: i !== 0 ? '1px solid var(--tx-border)' : 'none',
                }}
              >
                <div style={{ width: '36px', height: '36px', borderRadius: '10px', flexShrink: 0, backgroundColor: (cat?.color || '#E52B50') + '22', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: cat?.color || '#E52B50' }} />
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cat?.name || t('transactions.uncategorized')}</span>
                    {tx.note && <span style={{ fontSize: '12px', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} className="hidden sm:block">— {tx.note}</span>}
                  </div>
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{formatDate(tx.tx_date)}</span>
                </div>

                <div style={{ fontSize: '13px', fontWeight: 600, flexShrink: 0, color: isExpense ? 'var(--amaranth)' : '#10b981', maxWidth: '100px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {isExpense ? '−' : '+'}{formatMoney(tx.amount_cents, currency)}
                </div>

                <div style={{ display: 'flex', gap: '2px', flexShrink: 0 }}>
                  {pendingDeleteId === tx.id ? (
                    <>
                      <span style={{ fontSize: '11px', color: '#E52B50', fontWeight: 500, alignSelf: 'center', marginRight: '2px' }}>{t('transactions.confirmDelete')}</span>
                      <button style={iconBtn} title="Confirm" onClick={() => { setPendingDeleteId(null); deleteMutation.mutate(tx.id) }}
                        onMouseEnter={e => { e.currentTarget.style.color = '#059669'; e.currentTarget.style.background = 'rgba(5,150,105,0.08)' }}
                        onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-muted)'; e.currentTarget.style.background = 'transparent' }}
                      >
                        <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>
                      </button>
                      <button style={iconBtn} title="Cancel" onClick={() => setPendingDeleteId(null)}
                        onMouseEnter={e => { e.currentTarget.style.color = 'var(--text-primary)'; e.currentTarget.style.background = 'rgba(0,0,0,0.06)' }}
                        onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-muted)'; e.currentTarget.style.background = 'transparent' }}
                      >
                        <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" /></svg>
                      </button>
                    </>
                  ) : (
                    <>
                      <button style={iconBtn} onClick={() => { setMutError(''); setModal({ tx }) }}
                        onMouseEnter={e => { e.currentTarget.style.color = 'var(--amaranth)'; e.currentTarget.style.background = 'rgba(229,43,80,0.08)' }}
                        onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-muted)'; e.currentTarget.style.background = 'transparent' }}
                      >
                        <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                      </button>
                      <button style={iconBtn} onClick={() => setPendingDeleteId(tx.id)}
                        onMouseEnter={e => { e.currentTarget.style.color = 'var(--amaranth)'; e.currentTarget.style.background = 'rgba(229,43,80,0.08)' }}
                        onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-muted)'; e.currentTarget.style.background = 'transparent' }}
                      >
                        <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                      </button>
                    </>
                  )}
                </div>
              </motion.div>
            )
          })}
          </AnimatePresence>

          {hasNextPage && (
            <div style={{ borderTop: '1px solid var(--tx-border)', padding: '12px 16px', textAlign: 'center' }}>
              <span
                onClick={() => fetchNextPage()}
                style={{ fontSize: '13px', fontWeight: 500, cursor: 'pointer', color: isFetchingNextPage ? 'var(--text-muted)' : 'var(--amaranth)', opacity: isFetchingNextPage ? 0.6 : 1 }}
              >
                {isFetchingNextPage ? t('transactions.loading') : t('transactions.loadMore')}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Recurring section */}
      <div style={{ background: 'var(--surface)', border: '0.5px solid var(--border-card)', borderRadius: '14px', padding: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
          <h3 style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>{t('transactions.recurringTitle')}</h3>
          <motion.div whileTap={{ scale: 0.96 }} onClick={() => setShowRecurringModal(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '5px', background: 'var(--amaranth-btn)', color: 'white', fontSize: '12px', fontWeight: 500, padding: '6px 10px', borderRadius: '8px', cursor: 'pointer', userSelect: 'none' }}>
            <span style={{ fontSize: '14px', lineHeight: 1 }}>+</span> {t('transactions.add')}
          </motion.div>
        </div>
        {recurringList.length === 0 ? (
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>{t('transactions.recurringNone')}</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {recurringList.map((rt) => (
              <div key={rt.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', background: 'var(--bg)', borderRadius: '10px', border: '1px solid var(--border-card)', opacity: rt.is_active ? 1 : 0.5 }}>
                <div style={{ minWidth: 0, overflow: 'hidden' }}>
                  <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}>{formatMoney(rt.amount_cents, currency)}</span>
                  <span style={{ fontSize: '12px', color: 'var(--text-muted)', marginLeft: '8px' }}>{t(`transactions.${rt.frequency}`)}</span>
                  {rt.note && <span style={{ fontSize: '12px', color: 'var(--text-secondary)', marginLeft: '8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block', maxWidth: '100px', verticalAlign: 'middle' }}>— {rt.note}</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{t('transactions.nextDate')}: {rt.next_date}</span>
                  <button
                    title={rt.is_active ? t('transactions.pause') : t('transactions.resume')}
                    style={{ width: '24px', height: '24px', borderRadius: '6px', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
                    onClick={() => toggleRecurringMutation.mutate({ id: rt.id, is_active: !rt.is_active })}
                  >
                    {rt.is_active
                      ? <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 9v6m4-6v6" /></svg>
                      : <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" /></svg>
                    }
                  </button>
                  <button
                    style={{ width: '24px', height: '24px', borderRadius: '6px', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
                    onClick={() => deleteRecurringMutation.mutate(rt.id)}
                  >
                    <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <AnimatePresence>
        {modal !== null && (
          <TransactionModal
            transaction={modal.tx} categories={categories}
            onSave={handleSave} onClose={() => setModal(null)}
            loading={isMutating} error={mutError} initialType={modal.type}
          />
        )}
        {showClearConfirm && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            style={overlayStyle} onClick={() => setShowClearConfirm(false)}>
            <motion.div initial={{ opacity: 0, scale: 0.95, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.18 }}
              style={{ ...cardStyle, maxWidth: '360px', textAlign: 'center' }}
              onClick={(e) => e.stopPropagation()}>
              <div style={{ fontSize: '32px', marginBottom: '12px' }}>🗑️</div>
              <div style={{ display: 'flex', gap: '4px', marginBottom: '16px', background: 'var(--bg)', borderRadius: '10px', padding: '3px' }}>
                {['all', 'period'].map(mode => (
                  <div key={mode} onClick={() => setClearMode(mode)}
                    style={{ flex: 1, padding: '7px 4px', borderRadius: '8px', fontSize: '12px', fontWeight: 600, textAlign: 'center', cursor: 'pointer', transition: 'all 0.15s',
                      background: clearMode === mode ? 'var(--surface)' : 'transparent',
                      color: clearMode === mode ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}>
                    {mode === 'all' ? t('transactions.clearModeAll') : t('transactions.clearModePeriod')}
                  </div>
                ))}
              </div>
              <p style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 8px' }}>
                {clearMode === 'all' ? t('transactions.clearAllConfirmTitle') : t('transactions.clearPeriodTitle')}
              </p>
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '0 0 16px' }}>
                {clearMode === 'all' ? t('transactions.clearAllConfirmHint') : t('transactions.clearPeriodHint')}
              </p>
              {clearMode === 'period' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '16px', textAlign: 'left' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>{t('transactions.from')}</label>
                    <DateSelect value={clearFrom} onChange={setClearFrom} />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>{t('transactions.to')}</label>
                    <DateSelect value={clearTo} onChange={setClearTo} />
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', gap: '10px' }}>
                <motion.div whileTap={{ scale: 0.97 }} onClick={() => setShowClearConfirm(false)}
                  style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 500, textAlign: 'center', cursor: 'pointer', border: '1px solid var(--border-card)', color: 'var(--text-primary)', background: 'var(--surface)', userSelect: 'none' }}>
                  {t('transactions.clearAllCancel')}
                </motion.div>
                <motion.div whileTap={{ scale: 0.97 }}
                  onClick={() => clearAllMutation.mutate(
                    clearMode === 'period' ? { date_from: clearFrom, date_to: clearTo } : {}
                  )}
                  style={{ flex: 1, borderRadius: '10px', padding: '11px', fontSize: '13px', fontWeight: 600, textAlign: 'center', cursor: clearAllMutation.isPending ? 'not-allowed' : 'pointer', background: '#E52B50', color: 'white', opacity: clearAllMutation.isPending ? 0.7 : 1, userSelect: 'none' }}>
                  {clearAllMutation.isPending ? '…' : (clearMode === 'all' ? t('transactions.clearAllConfirmBtn') : t('transactions.clearPeriodConfirmBtn'))}
                </motion.div>
              </div>
            </motion.div>
          </motion.div>
        )}
        {showImport && (
          <ImportCsvModal
            onClose={() => setShowImport(false)}
            onSuccess={handleImportSuccess}
          />
        )}
        {showRecurringModal && (
          <RecurringModal
            onClose={() => setShowRecurringModal(false)}
            onSuccess={() => queryClient.invalidateQueries({ queryKey: ['recurring'] })}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

export default Transactions
