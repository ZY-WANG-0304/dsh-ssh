// part: 36-job-polling -- polling a long-running job (useJob)
    // ── polling a long job ─────────────────────────────────────────────────
    // 增量轮询：首包不带 since（服务端回最近 400 行），之后只带上一包的 cursor，
    // 客户端把新行续进 job.lines；服务端不支持增量时退回整包替换（旧行为）。
    const JOB_TAIL_LIMIT = 400

    // 组装轮询 URL：cursor 为 null 时与旧客户端完全一致。
    function jobPollUrl(jobId, cursor) {
      const since = cursor === null || cursor === undefined ? '' : `&since=${cursor}`
      return `/ssh-remote/jobs?id=${encodeURIComponent(jobId)}${since}`
    }

    // 合并一包快照：lost 表示游标落在服务端已丢弃的区间，必须整段替换。
    function mergeJobLines(previous, job, limit) {
      const incoming = Array.isArray(job?.lines) ? job.lines : []
      const replace = job?.incremental !== true || job?.lost === true
      const merged = replace ? incoming.slice() : (previous || []).concat(incoming)
      return merged.slice(-limit)
    }

    function useJob(jobId, onDone) {
      const [job, setJob] = useState(null)
      const [error, setError] = useState('')
      useEffect(() => {
        if (!jobId) { setJob(null); return undefined }
        let stopped = false
        let timer = null
        let failures = 0
        // 后端支持的增量轮询状态：cursor 有值才带 since。
        let cursor = null
        let lines = []
        let previousState = ''
        const schedule = (delay) => {
          if (!stopped) timer = setTimeout(tick, delay)
        }
        const tick = async () => {
          if (stopped) return
          // A hidden window does not need job progress; check back later
          // instead of issuing one request per second forever.
          if (typeof document !== 'undefined' && document.hidden) {
            schedule(5000)
            return
          }
          try {
            const data = await api('GET', jobPollUrl(jobId, cursor))
            if (stopped) return
            const nextLines = mergeJobLines(lines, data.job, JOB_TAIL_LIMIT)
            // 老 Host 不带 cursor/incremental：保持整包读取，绝不发 since。
            const incremental = data.job.incremental === true && typeof data.job.cursor === 'number'
            const nextCursor = incremental ? data.job.cursor : null
            // 没有新行、状态也没变时不重渲染；轮询节奏仍是 700ms。
            const changed = !incremental || nextCursor !== cursor || data.job.state !== previousState
            cursor = nextCursor
            previousState = data.job.state
            lines = nextLines
            if (changed) setJob({ ...data.job, lines })
            setError('')
            failures = 0
            if (data.job.state === 'succeeded' || data.job.state === 'failed' || data.job.state === 'cancelled') {
              if (onDone) onDone({ ...data.job, lines })
              return
            }
          } catch (err) {
            if (stopped) return
            setError(errorMessage(err))
            failures += 1
          }
          // Back off while the backend is unreachable instead of hammering it.
          schedule(Math.min(5000, 900 * (2 ** Math.min(failures, 3))))
        }
        const onVisible = () => {
          if (typeof document === 'undefined' || document.hidden) return
          if (timer) { clearTimeout(timer); timer = null }
          void tick()
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
        void tick()
        return () => {
          stopped = true
          if (timer) clearTimeout(timer)
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
        }
      }, [jobId])
      return { job, error }
    }
