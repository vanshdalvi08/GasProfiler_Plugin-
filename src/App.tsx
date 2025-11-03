import { useState, useEffect, useCallback, useRef } from 'react'
import { RemixClient, type GasTransaction, type CompilationResult } from './remixClient'
import { keccak256 } from 'js-sha3'
import { GasTable } from './components/GasTable'

function App() {
  const [connected, setConnected] = useState(false)
  const [transactions, setTransactions] = useState<GasTransaction[]>([])
  const clientRef = useRef<RemixClient | null>(null)
  const unsubscribeRef = useRef<(() => void) | null>(null)

  const pollIntervalRef = useRef<number | null>(null)

  useEffect(() => {
    const client = new RemixClient()
    clientRef.current = client

    const initConnection = async () => {
      // Show UI immediately to prevent infinite loading
      setConnected(true)
      
      // Setup compilation listener
      const handleCompilation = async (_fileName: string, _source: any, _languageVersion: string, data: any) => {
        if (data && data.contracts) {
          // Store contract ABIs for function name resolution
          for (const [file, contracts] of Object.entries(data.contracts)) {
            for (const [contractName, contractData] of Object.entries(contracts as any)) {
              if ((contractData as any).abi) {
                // Store in client
                const fullName = `${file}:${contractName}`
                ;(client as any).contracts = (client as any).contracts || new Map()
                ;(client as any).contracts.set(fullName, (contractData as any).abi)
                // Also store creation bytecode for deployment matching
                const bytecode = (contractData as any)?.evm?.bytecode?.object
                if (bytecode && typeof bytecode === 'string' && bytecode.length > 0) {
                  ;(client as any).bytecodes = (client as any).bytecodes || new Map()
                  ;(client as any).bytecodes.set(fullName, bytecode)
                }
                // Keep track of the most recent compiled contract name
                ;(client as any).lastCompiledContractName = contractName
              }
            }
          }
        }
      }

      // Connect in background (non-blocking)
      client.connect()
        .then(() => {
          console.log('Client connected, setting up listeners')
          
          // Setup listeners after connection
          setTimeout(() => {
            try {
              // Listen to compilation results
              client.on('solidity', 'compilationFinished', handleCompilation)
              
              // Try to get initial compilation result
              client.call('compiler', 'getCompilationResult')
                .then((compilationResult: any) => {
                  if (compilationResult && compilationResult.contracts) {
                    handleCompilation('', null, '', compilationResult)
                  }
                })
                .catch((_e: any) => {
                  // Ignore if not available
                })

              // Setup transaction listener - try multiple ways
              console.log('Setting up transaction listeners...')
              
              const txHandler = async (tx: any) => {
                console.log('Transaction event received:', tx)
                await handleTransaction(tx)
              }
              
              // Try listening to ALL udapp events to see what's emitted
              // wildcard handler removed (unused)
              
              // Listen to multiple event types
              const eventsToListen = [
                'transactionExecuted',
                'transactionReceipt', 
                'newTransaction',
                'receipt',
                'execution',
                'transactionHash'
              ]
              
              try {
                const remixClient = client.getClient()
                if (remixClient && remixClient.udapp) {
                  // Listen to specific events
                  eventsToListen.forEach(eventName => {
                    try {
                      if (typeof remixClient.udapp.on === 'function') {
                        remixClient.udapp.on(eventName, txHandler)
                        console.log(`✓ Listener attached to udapp.${eventName}`)
                      }
                  } catch (_e) {
                    console.warn(`Failed to listen to ${eventName}:`, _e)
                    }
                  })
                  
                  // Also try listening to all events
                  if (typeof remixClient.udapp.on === 'function') {
                    // Listen with a wildcard approach
                    remixClient.udapp.on('transactionExecuted', txHandler)
                    console.log('✓ Main transactionExecuted listener attached')
                  }
                  
                  // Try terminal/log events - Remix might emit contract names there
                  if (remixClient.terminal && typeof remixClient.terminal.on === 'function') {
                    remixClient.terminal.on('log', (log: any) => {
                      // Handle both string and object logs
                      const logText = typeof log === 'string' ? log : 
                                     (log?.text || log?.message || log?.value || JSON.stringify(log) || '')
                      console.log('Terminal log received:', logText.substring(0, 200)) // Log first 200 chars
                      
                      // Check if log contains contract constructor info like "SimpleStorage. (constructor)"
                      if (logText && logText.length > 0) {
                        // Pattern 1: "to: SimpleStorage. (constructor)" - most common
                        const constructorMatch = logText.match(/to:\s*(\w+)\.\s*\(?\s*constructor\s*\)?/i)
                        if (constructorMatch) {
                          const contractName = constructorMatch[1]
                          console.log('✓ Found contract name in terminal (constructor):', contractName)
                          
                          // Initialize maps if needed
                          if (!(client as any).contractNameMap) {
                            ;(client as any).contractNameMap = new Map()
                          }
                          if (!(client as any).pendingContractNames) {
                            ;(client as any).pendingContractNames = []
                          }
                          if (!(client as any).addressNameMap) {
                            ;(client as any).addressNameMap = new Map()
                          }
                          ;(client as any).__lastSeenContractName = { name: contractName, timestamp: Date.now() }
                          
                          // Try to extract transaction hash from the log
                          const hashMatch = logText.match(/hash:\s*(0x[a-fA-F0-9]+)/i)
                          if (hashMatch) {
                            const hash = hashMatch[1].toLowerCase()
                            ;(client as any).contractNameMap.set(hash, contractName)
                            console.log('✓ Stored contract name mapping by hash:', hash, '->', contractName)

                            // Immediately update any existing transaction with this hash
                            setTransactions(prev => prev.map(t => {
                              if (t.contractName === 'Unknown Contract' && t.transactionHash?.toLowerCase() === hash) {
                                return { ...t, contractName }
                              }
                              return t
                            }))
                          } else {
                            // If no hash found, store it as pending (will match by deployment characteristics)
                            ;(client as any).pendingContractNames.push({
                              name: contractName,
                              timestamp: Date.now()
                            })
                            console.log('✓ Stored pending contract name (no hash yet):', contractName)

                            // Heuristic: update the most recent Unknown deployment in the UI
                            setTransactions(prev => {
                              const cutoff = Date.now() - 120000
                              const idx = prev.findIndex(t => t.contractName === 'Unknown Contract' && (/deploy/i.test(t.functionName) || t.functionName === 'Contract Deployment') && t.timestamp >= cutoff)
                              if (idx === -1) return prev
                              const clone = [...prev]
                              clone[idx] = { ...clone[idx], contractName }
                              return clone
                            })
                          }
                        }
                        
                        // Pattern 2: "creation of SimpleStorage pending..." - also common
                        const creationMatch = logText.match(/creation\s+of\s+(\w+)/i)
                        if (creationMatch) {
                          const contractName = creationMatch[1]
                          console.log('✓ Found contract name in terminal (creation):', contractName)
                          
                          if (!(client as any).contractNameMap) {
                            ;(client as any).contractNameMap = new Map()
                          }
                          if (!(client as any).pendingContractNames) {
                            ;(client as any).pendingContractNames = []
                          }
                          if (!(client as any).addressNameMap) {
                            ;(client as any).addressNameMap = new Map()
                          }
                          ;(client as any).__lastSeenContractName = { name: contractName, timestamp: Date.now() }
                          
                          const hashMatch = logText.match(/hash:\s*(0x[a-fA-F0-9]+)/i)
                          if (hashMatch) {
                            const hash = hashMatch[1].toLowerCase()
                            ;(client as any).contractNameMap.set(hash, contractName)
                            console.log('✓ Stored contract name mapping (creation pattern):', hash, '->', contractName)

                            // Immediately update any existing transaction with this hash
                            setTransactions(prev => prev.map(t => {
                              if (t.contractName === 'Unknown Contract' && t.transactionHash?.toLowerCase() === hash) {
                                return { ...t, contractName }
                              }
                              return t
                            }))
                          } else {
                            ;(client as any).pendingContractNames.push({
                              name: contractName,
                              timestamp: Date.now()
                            })
                            console.log('✓ Stored pending contract name (creation, no hash):', contractName)

                            // Heuristic: update the most recent Unknown deployment in the UI
                            setTransactions(prev => {
                              const cutoff = Date.now() - 120000
                              const idx = prev.findIndex(t => t.contractName === 'Unknown Contract' && (/deploy/i.test(t.functionName) || t.functionName === 'Contract Deployment') && t.timestamp >= cutoff)
                              if (idx === -1) return prev
                              const clone = [...prev]
                              clone[idx] = { ...clone[idx], contractName }
                              return clone
                            })
                          }
                        }

                        // Pattern 3: map contract address -> name if both present across logs
                        const addrMatch = logText.match(/contract\s+address\s*(0x[a-fA-F0-9]{40})/i)
                        if (addrMatch && (client as any).__lastSeenContractName) {
                          const seen = (client as any).__lastSeenContractName
                          if (Date.now() - seen.timestamp < 30000) {
                            const addr = addrMatch[1].toLowerCase()
                            ;(client as any).addressNameMap.set(addr, seen.name)
                            console.log('✓ Stored address -> name mapping:', addr, '->', seen.name)
                            // Update existing transactions with this address (longer window)
                            setTransactions(prev => prev.map(t => {
                              if (t.contractName === 'Unknown Contract' && t.contractAddress && t.contractAddress.toLowerCase() === addr) {
                                return { ...t, contractName: seen.name }
                              }
                              return t
                            }))
                          }
                        }
                      }
                    })
                    console.log('✓ Terminal log listener attached successfully')
                  } else {
                    console.warn('Terminal plugin not available or log listener not supported')
                  }
                }
              } catch (_e) {
                console.warn('Direct client access failed:', _e)
              }
              
              // Also use our wrapper methods
              try {
                const unsubscribe = client.onTransactionExecuted(txHandler)
                unsubscribeRef.current = unsubscribe
              } catch (_e) {
                console.warn('onTransactionExecuted failed:', _e)
              }
              
              // Use the new listenToTransactions method (non-blocking)
              client.listenToTransactions(txHandler).catch((e: any) => {
                console.warn('listenToTransactions failed:', e)
              })
              
              // Poll for recent transactions as fallback
              let lastPolledHashes = new Set<string>()
              const pollForTransactions = async () => {
                try {
                  // Try to get transaction history or last transaction
                  try {
                    const history = await client.call('udapp', 'getTransactions')
                    if (history && Array.isArray(history) && history.length > 0) {
                      // Process all transactions, newest first
                      for (const tx of history.reverse()) {
                        const txHash = tx.hash || tx.transactionHash
                        if (txHash && !lastPolledHashes.has(txHash)) {
                          console.log('Found new transaction via polling:', tx)
                          lastPolledHashes.add(txHash)
                          
                          // Note: getReceipt and getTransaction are not exposed
                          // Just use the transaction data directly
                          await txHandler(tx)
                        }
                      }
                      
                      // Note: Receipt fetching for pending transactions removed since getReceipt is not exposed
                      // Pending transactions will remain pending unless the transactionExecuted event provides receipt data
                    }
                  } catch (_e) {
                    // Ignore if method doesn't exist
                  }
                } catch (e) {
                  // Ignore polling errors
                }
              }
              
              // Poll every 2 seconds as fallback
              pollIntervalRef.current = window.setInterval(pollForTransactions, 2000)
              
              // Note: Receipt polling removed since getReceipt is not exposed
              
              console.log('Transaction listeners setup complete')
            } catch (_e) {
              console.warn('Could not set up listeners:', _e)
            }
          }, 500)
        })
        .catch((error) => {
          console.error('Connection error:', error)
          // UI is already shown, so we can continue
        })
    }

    initConnection()

    return () => {
      if (unsubscribeRef.current) {
        unsubscribeRef.current()
      }
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current)
        pollIntervalRef.current = null
      }
      if (clientRef.current) {
        try {
          clientRef.current.disconnect()
        } catch (_e) {
          // Ignore disconnect errors
        }
      }
    }
  }, [])

  const computeMethodId = useCallback((functionSignature: string): string => {
    // Compute keccak256 hash of function signature and take first 4 bytes (8 hex chars)
    // Function signature format: "functionName(type1,type2)"
    try {
      const hash = keccak256(functionSignature)
      // Take first 8 hex characters (4 bytes) and add 0x prefix
      return '0x' + hash.substring(0, 8)
    } catch {
      return ''
    }
  }, [])

  const getFunctionSignature = useCallback((abiItem: any): string => {
    // Build function signature from ABI item: "functionName(type1,type2,...)"
    if (!abiItem.name) {
      return ''
    }
    // Handle functions with no parameters
    if (!abiItem.inputs || abiItem.inputs.length === 0) {
      return `${abiItem.name}()`
    }
    const paramTypes = abiItem.inputs.map((input: any) => input.type).join(',')
    return `${abiItem.name}(${paramTypes})`
  }, [])

  const getContractInfo = useCallback(async (tx: any): Promise<{ address: string; name: string }> => {
    // Extract contract address
    let contractAddress = ''
    const to = tx.to || tx.transaction?.to || tx.receipt?.to || ''
    const isDeployment = !to || to === '' || to === '0x' || to === null
    
    // For deployments, check multiple possible locations for contract address
    if (isDeployment) {
      contractAddress = tx.contractAddress || 
                       tx.createdAddress || 
                       tx.receipt?.contractAddress ||
                       tx.receipt?.contractAddress?.toLowerCase?.() ||
                       tx.contract?.address ||
                       tx.deployedAddress ||
                       tx.address ||
                       ''
      
      // Also check if transaction result has contract address
      if (!contractAddress && tx.result) {
        contractAddress = tx.result.contractAddress || tx.result.address || ''
      }
      
      // Check receipt logs for contract address (sometimes it's in the logs)
      if (!contractAddress && tx.receipt && tx.receipt.logs && tx.receipt.logs.length > 0) {
        // Sometimes contract address is in the first log's address field for deployments
        const firstLog = tx.receipt.logs[0]
        if (firstLog && firstLog.address) {
          contractAddress = firstLog.address
        }
      }
    } else {
      contractAddress = to
    }
    
    // Extract contract name
    let contractName = 'Unknown Contract'
    const txHash = tx.hash || tx.transactionHash || tx.transaction?.hash || tx.receipt?.transactionHash || ''
    
    // Check console logs first - Remix often logs contract names
    // Look for patterns like:
    // - "SimpleStorage.setNumber"
    // - "SimpleStorage. (constructor)"
    // - "SimpleStorage.constructor"
    // - "SimpleStorage. (constructor)" with spaces
    const consoleLog = (tx.logMessage || tx.message || tx.name || '').toString()
    if (consoleLog) {
      // Pattern 1: "ContractName. (constructor)" or "ContractName.constructor"
      const constructorMatch = consoleLog.match(/(\w+)\.\s*\(?constructor\)?/i)
      if (constructorMatch) {
        contractName = constructorMatch[1]
        console.log('Found contract name from constructor pattern:', contractName, 'in:', consoleLog)
        return { address: contractAddress || 'Deployment', name: contractName }
      }
      
      // Pattern 2: "ContractName.functionName"
      const functionMatch = consoleLog.match(/(\w+)\.(\w+)/)
      if (functionMatch) {
        contractName = functionMatch[1]
        console.log('Found contract name from function pattern:', contractName, 'in:', consoleLog)
        return { address: contractAddress || 'Deployment', name: contractName }
      }
      
      // Pattern 3: Just "ContractName" (might be in transaction name)
      const nameMatch = consoleLog.match(/^(\w+)$/)
      if (nameMatch && consoleLog.length < 50) {
        // Only if it's a short name (likely a contract name)
        contractName = nameMatch[1]
        console.log('Found contract name as direct name:', contractName)
        return { address: contractAddress || 'Deployment', name: contractName }
      }
    }
    
    // Check transaction name field (Remix sometimes stores it there)
    const txName = tx.name || tx.contractName || ''
    if (txName && !txName.includes('0x') && txName.length < 50) {
      contractName = txName
      console.log('Found contract name from tx.name:', contractName)
      return { address: contractAddress || 'Deployment', name: contractName }
    }
    
    // Try to match contract address with deployed instances
    // Note: Compiler might not be registered/available, so handle gracefully
    try {
      const compilationResult = await clientRef.current?.getCompilationResult()
      if (compilationResult && compilationResult.contracts) {
        // Get contract names from compilation
        const contractNames: string[] = []
        for (const [_file, contracts] of Object.entries(compilationResult.contracts)) {
          for (const contractName of Object.keys(contracts as any)) {
            contractNames.push(contractName)
          }
        }
        
        // If deployment, try to match using creation bytecode first
        if (isDeployment) {
          let creationData = tx.input || tx.data || tx.transaction?.input || tx.transaction?.data || ''
          // If creation data looks truncated/missing, try node RPC to fetch full tx by hash
          if ((!creationData || (typeof creationData === 'string' && creationData.length < 20)) && txHash && clientRef.current) {
            try {
              const fullTx = await clientRef.current.call('udapp', 'call', 'eth_getTransactionByHash', [txHash])
              if (fullTx?.input && typeof fullTx.input === 'string') {
                creationData = fullTx.input
              }
            } catch {}
          }
          if (typeof creationData === 'string' && creationData.startsWith('0x') && creationData.length > 10) {
            let matched: string | null = null
            for (const [_f, contracts] of Object.entries(compilationResult.contracts)) {
              for (const [nm, cd] of Object.entries(contracts as any)) {
                const bytecode: string | undefined = (cd as any)?.evm?.bytecode?.object
                if (bytecode) {
                  const normalized = bytecode.startsWith('0x') ? bytecode.toLowerCase() : ('0x' + bytecode.toLowerCase())
                  if (creationData.toLowerCase().startsWith(normalized)) {
                    matched = nm
                    break
                  }
                }
              }
              if (matched) break
            }
            if (matched) {
              contractName = matched
              console.log('✓ Matched deployment by creation bytecode:', contractName)
            }
          }
          // Fallback: most recently compiled contract name
          if (contractName === 'Unknown Contract' && contractNames.length > 0) {
            contractName = contractNames[contractNames.length - 1] || contractNames[0]
            console.log('Using fallback contract name from compilation:', contractName)
          }
        }
      }
    } catch (_e: any) {
      // Silently ignore compiler errors - it's not always available
      // Terminal log detection should handle contract names instead
      if (!_e?.message?.includes('not registered') && !_e?.message?.includes('compiler')) {
        console.warn('Error getting contract name from compilation:', _e)
      }
    }

    // Extra: use stored bytecodes from compilationFinished if compiler API unavailable
    if (contractName === 'Unknown Contract' && isDeployment) {
      try {
        const storedBytecodes: Map<string, string> | undefined = (clientRef.current as any)?.bytecodes
        let creationData = tx.input || tx.data || tx.transaction?.input || tx.transaction?.data || ''
        if ((!creationData || (typeof creationData === 'string' && creationData.length < 20)) && txHash && clientRef.current) {
          try {
            const fullTx = await clientRef.current.call('udapp', 'call', 'eth_getTransactionByHash', [txHash])
            if (fullTx?.input && typeof fullTx.input === 'string') {
              creationData = fullTx.input
            }
          } catch {}
        }
        if (storedBytecodes && typeof creationData === 'string' && creationData.startsWith('0x') && creationData.length > 10) {
          for (const [full, bc] of storedBytecodes.entries()) {
            const nm = full.includes(':') ? full.split(':')[1] : full
            const normalized = bc.startsWith('0x') ? bc.toLowerCase() : ('0x' + bc.toLowerCase())
            if (creationData.toLowerCase().startsWith(normalized)) {
              contractName = nm
              console.log('✓ Matched deployment by stored bytecode:', contractName)
              break
            }
          }
        }
      } catch {}
    }
    
    // For function calls, try to match by checking which contract's ABI matches the function
    if (!isDeployment && contractAddress) {
      try {
        // Try to get compilation result (may fail if compiler not registered)
        let compilationResult: CompilationResult | null = null
        try {
          compilationResult = clientRef.current
            ? (await clientRef.current.getCompilationResult()) ?? null
            : null
        } catch (_e: any) {
          // Compiler not available - use stored contracts only
          if (!_e?.message?.includes('not registered') && !_e?.message?.includes('compiler')) {
            console.warn('Could not get compilation result:', _e)
          }
        }
        
        const storedContracts = (clientRef.current as any)?.contracts || new Map()
        
        // Collect all ABIs
        const allABIs: Array<{ abi: any[], contractName: string }> = []
        
        if (compilationResult && compilationResult.contracts) {
        for (const [_file, contracts] of Object.entries(compilationResult.contracts)) {
          for (const [_contractName, contractData] of Object.entries(contracts as any)) {
              if ((contractData as any).abi && Array.isArray((contractData as any).abi)) {
              allABIs.push({ abi: (contractData as any).abi, contractName: _contractName as string })
              }
            }
          }
        }
        
        if (storedContracts instanceof Map) {
          for (const [fullName, abi] of storedContracts.entries()) {
            const contractName = fullName.includes(':') 
              ? fullName.split(':')[1] 
              : fullName
            if (Array.isArray(abi)) {
              allABIs.push({ abi, contractName })
            }
          }
        }
        
        // Try to find contract by matching function signature
        const inputData = tx.input || tx.data || tx.transaction?.input || tx.transaction?.data || ''
        if (inputData && inputData.length >= 10) {
          const methodId = inputData.substring(0, 10).toLowerCase()
          
          for (const { abi, contractName: name } of allABIs) {
            const functions = abi.filter(item => item.type === 'function' && item.name)
            for (const func of functions) {
              const signature = getFunctionSignature(func)
              if (signature) {
                const computedMethodId = computeMethodId(signature)
                if (computedMethodId.toLowerCase() === methodId) {
                  contractName = name
                  return { address: contractAddress, name: contractName }
                }
              }
            }
          }
        }
      } catch (_e) {
        console.warn('Error matching contract by ABI:', _e)
      }
    }
    
    // FINAL FALLBACK for deployments: use last compiled contract name if still unknown
    if (isDeployment && (contractName === 'Unknown Contract' || !contractName)) {
      const lastCompiled = (clientRef.current as any)?.lastCompiledContractName
      if (lastCompiled && typeof lastCompiled === 'string') {
        contractName = lastCompiled
        console.log('Using last compiled contract name as fallback:', contractName)
      }
    }

    return { address: contractAddress || 'N/A', name: contractName }
  }, [computeMethodId, getFunctionSignature])

  const getFunctionName = useCallback(async (tx: any): Promise<string> => {
    // Check for constructor/deployment first
    const to = tx.to || tx.transaction?.to || tx.receipt?.to || ''
    const isDeployment = !to || to === '' || to === '0x' || to === null
    
    // Extract input data from multiple locations
    const inputData = tx.input || tx.data || 
                     tx.transaction?.input || tx.transaction?.data ||
                     tx.receipt?.input || tx.receipt?.data || ''
    
    // Check console logs for hints - Remix often logs function names
    const consoleLog = tx.logMessage || tx.message || ''
    if (consoleLog) {
      // Look for patterns like "SimpleStorage.setNumber" or "SimpleStorage.constructor"
      const match = consoleLog.match(/(\w+)\.(\w+)/)
      if (match) {
        const contractName = match[1]
        const functionName = match[2]
        if (functionName === 'constructor') {
          return `Deploy ${contractName}`
        }
        return functionName
      }
    }
    
    if (isDeployment) {
      // Try to get contract name from compilation result
      try {
        const compilationResult = await clientRef.current?.getCompilationResult()
        if (compilationResult && compilationResult.contracts) {
          for (const [_file, contracts] of Object.entries(compilationResult.contracts)) {
            const contractNames = Object.keys(contracts as any)
            if (contractNames.length > 0) {
              return `Deploy ${contractNames[0]}`
            }
          }
        }
      } catch (e) {
        // Ignore
      }
      return 'Contract Deployment'
    }
    
    if (!inputData || inputData === '0x' || inputData.length < 10) {
      return 'Unknown Call'
    }

    const methodId = inputData.substring(0, 10).toLowerCase()

    try {
      // Try to get compilation result to find function names
      const compilationResult = await clientRef.current?.getCompilationResult()
      
      // Also try to get contracts from the client's stored ABIs
      const storedContracts = (clientRef.current as any)?.contracts || new Map()
      
      // Collect all ABIs from both sources
      const allABIs: Array<{ abi: any[], contractName: string, file: string }> = []
      
      // Add from compilation result
      if (compilationResult && compilationResult.contracts) {
          for (const [_file, contracts] of Object.entries(compilationResult.contracts)) {
          for (const [_contractName, contractData] of Object.entries(contracts as any)) {
            if ((contractData as any).abi && Array.isArray((contractData as any).abi)) {
              allABIs.push({ abi: (contractData as any).abi, contractName: _contractName as string, file: _file as string })
            }
          }
        }
      }
      
      // Add from stored contracts (from compilation listener)
      if (storedContracts instanceof Map) {
        for (const [fullName, abi] of storedContracts.entries()) {
          const [file, contractName] = fullName.includes(':') 
            ? fullName.split(':') 
            : ['', fullName]
          if (Array.isArray(abi)) {
            allABIs.push({ abi, contractName, file })
          }
        }
      }
      
      // Match method ID to function
      for (const { abi } of allABIs) {
        const functions = abi.filter(item => item.type === 'function' && item.name)
        
        for (const func of functions) {
          const signature = getFunctionSignature(func)
          if (signature) {
            const computedMethodId = computeMethodId(signature)
            if (computedMethodId.toLowerCase() === methodId) {
              // Found a match!
              console.log(`Matched method ID ${methodId} to function ${func.name} from signature "${signature}"`)
              return func.name
            }
          }
        }
      }
      
      // Log for debugging if we have ABIs but no match
      if (allABIs.length > 0) {
        console.log(`No match found for method ID ${methodId}. Available functions:`, 
          allABIs.flatMap(({ abi }) => 
            abi.filter(item => item.type === 'function' && item.name)
              .map(func => {
                const sig = getFunctionSignature(func)
                return { name: func.name, signature: sig, methodId: sig ? computeMethodId(sig) : 'N/A' }
              })
          )
        )
      }
      
      // If no exact match, but we have functions, we could return a generic name
      // But it's better to show the method ID if we can't match
    } catch (e) {
      console.warn('Error in getFunctionName:', e)
    }

    // If we can't find the function name, return a more descriptive method ID
    return `Method 0x${methodId.substring(2, 10)}`
  }, [computeMethodId, getFunctionSignature])

  const parseGasValue = useCallback((value: any): number => {
    if (!value && value !== 0) return 0
    
    // Handle BigInt
    if (typeof value === 'bigint') {
      return Number(value)
    }
    
    if (typeof value === 'number') return value
    
    const str = String(value)
    
    // Handle hex strings (0x...) or decimal strings
    if (str.startsWith('0x')) {
      return parseInt(str, 16) || 0
    }
    
    // Handle strings with "gas" suffix like "152894 gas"
    const match = str.match(/(\d+)\s*gas/i)
    if (match) {
      return parseInt(match[1], 10) || 0
    }
    
    // Try parsing as decimal
    return parseInt(str, 10) || 0
  }, [])

  const handleTransaction = useCallback(async (tx: any) => {
    try {
      console.log('handleTransaction called with:', tx)
      if (!tx) {
        console.warn('handleTransaction: no transaction data')
        return
      }

      let gasUsed = 0
      let transactionHash = ''
      let status: 'success' | 'error' | 'pending' = 'pending'
      let inputData = ''

      // Extract transaction hash first - check multiple locations
      transactionHash = tx.hash || tx.transactionHash || tx.transaction?.hash || 
                        tx.receipt?.transactionHash || tx.receipt?.hash || 
                        (tx.transaction && typeof tx.transaction === 'string' ? tx.transaction : '') || ''

      // Extract input data for function name parsing
      inputData = tx.input || tx.data || tx.transaction?.input || tx.transaction?.data || 
                  tx.receipt?.input || tx.receipt?.data || ''

      // Log full transaction for debugging (only for deployments to avoid spam)
      const isDeploymentCheck = !(tx.to || tx.transaction?.to || tx.receipt?.to) || 
                                (tx.to === '' || tx.to === '0x' || tx.to === null)
      if (isDeploymentCheck) {
        console.log('=== DEPLOYMENT TRANSACTION ===')
        console.log('Full transaction object:', JSON.stringify(tx, (_key, value) => 
          typeof value === 'bigint' ? value.toString() : value, 2))
        console.log('Transaction keys:', Object.keys(tx))
        console.log('Transaction.to:', tx.to)
        console.log('Transaction.contractAddress:', tx.contractAddress)
        console.log('Transaction.name:', tx.name)
        console.log('Transaction.contractName:', tx.contractName)
      }
      
      // Extract gas data - prioritize gasUsed over gas (gas is limit, gasUsed is actual)
      // Check receipt first if available
      if (tx.receipt) {
        gasUsed = parseGasValue(
          tx.receipt.gasUsed || 
          tx.receipt.gas_used || 
          tx.receipt.cumulativeGasUsed ||
          tx.receipt.gas
        )
        const receiptStatus = tx.receipt.status
        if (receiptStatus === '0x0' || receiptStatus === '0x00' || receiptStatus === 0 || receiptStatus === false) {
          status = 'error'
        } else {
          status = 'success'
        }
      } else {
        // No receipt - work with what we have in the transaction event
        // Priority: gasUsed > transaction.gasUsed > gas (gas limit as fallback)
        gasUsed = parseGasValue(
          tx.gasUsed || 
          tx.gas_used ||
          tx.transaction?.gasUsed ||
          tx.transaction?.gas_used ||
          tx.gas || // This might be gas limit, but better than nothing
          tx.transaction?.gas ||
          tx.gasLimit ||
          tx.transaction?.gasLimit ||
          0
        )
        
        // Determine status - if transactionExecuted event fired, it likely succeeded
        // Check for explicit status indicators
        if (tx.status !== undefined) {
          const txStatus = tx.status
          if (txStatus === '0x0' || txStatus === 0 || txStatus === false || txStatus === 'failed') {
            status = 'error'
          } else if (txStatus === '0x1' || txStatus === 1 || txStatus === true || txStatus === 'success') {
            status = 'success'
          } else {
            status = 'success' // Default to success if event fired
          }
        } else if (tx.error || tx.failed) {
          status = 'error'
        } else {
          // If transactionExecuted event fired, transaction likely succeeded
          // However, if we only have gas limit (not gasUsed), mark as pending
          if (tx.gasUsed !== undefined || tx.gas_used !== undefined || tx.transaction?.gasUsed !== undefined) {
            status = 'success' // We have gasUsed, so transaction completed
          } else if (tx.gas && !tx.gasUsed) {
            // Only have gas limit, not gas used - transaction might still be pending
            status = 'pending'
          } else {
            status = 'success' // Event fired, assume success
          }
        }
      }
      
      console.log('Extracted gas and status:', { gasUsed, status, hasGasUsed: !!tx.gasUsed, hasGas: !!tx.gas })

      // If no transaction hash, generate one from available data
      if (!transactionHash) {
        const hashData = tx.hash || tx.id || `${inputData}-${Date.now()}`
        transactionHash = hashData || `temp-${Date.now()}-${Math.random().toString(36).substring(7)}`
      }

      // Get function name - pass input data explicitly
      let functionName = 'Unknown'
      try {
        functionName = await getFunctionName({ ...tx, transaction: { ...tx.transaction, data: inputData } })
      } catch (e) {
        console.warn('Error getting function name:', e)
      }

      // Get contract info (address and name)
      // For deployments, try to extract console log info more thoroughly
      let contractAddress = ''
      let contractName = 'Unknown Contract'
      const isDeployment = !(tx.to || tx.transaction?.to || tx.receipt?.to) || 
                           (tx.to === '' || tx.to === '0x' || tx.to === null)
      
      // Initialize deployment tracking if needed
      if (!(clientRef.current as any).recentDeployments) {
        ;(clientRef.current as any).recentDeployments = []
      }
      
      // First, check if we have a stored contract name mapping from terminal logs
      try {
        const contractNameMap = (clientRef.current as any)?.contractNameMap
        const pendingContractNames = (clientRef.current as any)?.pendingContractNames || []
        
        if (contractNameMap && transactionHash) {
          const mappedName = contractNameMap.get(transactionHash.toLowerCase())
          if (mappedName) {
            contractName = mappedName
            console.log('✓ Found contract name from terminal log mapping (by hash):', contractName)
          }
        }
        
        // If no hash match and this is a deployment, try pending names (most recent)
        if (contractName === 'Unknown Contract' && isDeployment && pendingContractNames.length > 0) {
          // Get the most recent pending contract name (likely the one being deployed)
          const mostRecent = pendingContractNames[pendingContractNames.length - 1]
          // Only use if it's recent (within last 30 seconds)
          if (Date.now() - mostRecent.timestamp < 30000) {
            contractName = mostRecent.name
            console.log('✓ Found contract name from pending names:', contractName)
            // Store this mapping now that we have the hash
            if (transactionHash) {
              if (!(clientRef.current as any).contractNameMap) {
                ;(clientRef.current as any).contractNameMap = new Map()
              }
              ;(clientRef.current as any).contractNameMap.set(transactionHash.toLowerCase(), contractName)
              // Remove from pending
              ;(clientRef.current as any).pendingContractNames = pendingContractNames.slice(0, -1)
            }
          }
        }
      } catch (e) {
        console.warn('Error checking contract name mappings:', e)
      }
      
      // Check transaction object directly for contract name patterns
      // Sometimes Remix puts it in fields like "to" when it's a deployment: "SimpleStorage. (constructor)"
      const txToString = (tx.to || tx.transaction?.to || '').toString()
      if (txToString && txToString.includes('.') && !txToString.startsWith('0x')) {
        const directMatch = txToString.match(/(\w+)\.\s*\(?\s*constructor\s*\)?/i)
        if (directMatch) {
          contractName = directMatch[1]
          console.log('✓ Found contract name directly in tx.to field:', contractName)
          // Store this for future reference
          if (transactionHash && contractName !== 'Unknown Contract') {
            if (!(clientRef.current as any).contractNameMap) {
              ;(clientRef.current as any).contractNameMap = new Map()
            }
            ;(clientRef.current as any).contractNameMap.set(transactionHash.toLowerCase(), contractName)
          }
        }
      }
      
      // First, check if we have console log data in various fields
      const consoleData = tx.logMessage || tx.message || tx.name || tx.contractName || 
                         tx.contract?.name || tx.result?.contractName || ''
      
      console.log('Console/log data available:', consoleData)
      if (isDeploymentCheck) {
        console.log('Transaction keys:', Object.keys(tx))
      }
      
      try {
        // Pass enhanced transaction object with console data
        const enhancedTx = {
          ...tx,
          logMessage: consoleData || tx.logMessage || tx.message,
          message: consoleData || tx.message,
          name: tx.name || tx.contractName || consoleData
        }
        
        const contractInfo = await getContractInfo(enhancedTx)
        contractAddress = contractInfo.address
        
        // Only use contractInfo.name if we don't already have a mapped name
        if (contractName === 'Unknown Contract' || contractInfo.name !== 'Unknown Contract') {
          contractName = contractInfo.name
        }
        
        console.log('Contract info result:', { contractAddress, contractName, isDeployment })
        
        // If this is a deployment, store it for potential backtracking
        if (isDeployment) {
          const recentDeployments = (clientRef.current as any).recentDeployments || []
          recentDeployments.push({
            hash: transactionHash,
            timestamp: Date.now(),
            contractName,
            contractAddress
          })
          // Keep only last 5 deployments (last 60 seconds)
          ;(clientRef.current as any).recentDeployments = recentDeployments
            .filter((d: any) => Date.now() - d.timestamp < 60000)
            .slice(-5)
          console.log('Stored deployment for backtracking:', { hash: transactionHash, contractName })
        }
        
        // If this is a function call with a contract name, try to update recent deployments
        if (!isDeployment && contractName !== 'Unknown Contract') {
          const recentDeployments = (clientRef.current as any).recentDeployments || []
          // Find the most recent "Unknown Contract" deployment (likely the one we just deployed)
          const unknownDeployment = recentDeployments
            .filter((dep: any) => dep.contractName === 'Unknown Contract')
            .sort((a: any, b: any) => b.timestamp - a.timestamp)[0]
          
          // If we found one within the last 30 seconds, assume it's the same contract
          if (unknownDeployment && Date.now() - unknownDeployment.timestamp < 30000) {
            console.log('✓ Backtracking: Found recent deployment, updating to:', contractName)
            console.log('  Deployment hash:', unknownDeployment.hash)
            console.log('  Function call hash:', transactionHash)
            console.log('  Time difference:', Date.now() - unknownDeployment.timestamp, 'ms')
            
            // Update the deployment in our stored transactions
            setTransactions((prev) => {
              return prev.map(t => {
                if (t.transactionHash === unknownDeployment.hash && t.contractName === 'Unknown Contract') {
                  console.log('✓ Updating deployment transaction:', t.transactionHash.substring(0, 10) + '...', '->', contractName)
                  return { 
                    ...t, 
                    contractName, 
                    contractAddress: contractAddress || t.contractAddress 
                  }
                }
                return t
              })
            })
            // Also update in recentDeployments
            unknownDeployment.contractName = contractName
            if (contractAddress) {
              unknownDeployment.contractAddress = contractAddress
            }
          }

          // Additional robust backtracking by address and heuristics
          if (contractAddress) {
            setTransactions((prev) => {
              const cutoff = Date.now() - 60000
              return prev.map(t => {
                const looksLikeDeployment = /deploy/i.test(t.functionName) || t.functionName === 'Contract Deployment'
                const addressMatches = t.contractAddress && t.contractAddress.toLowerCase() === contractAddress.toLowerCase()
                const isRecent = t.timestamp >= cutoff
                if (t.contractName === 'Unknown Contract' && isRecent && (addressMatches || looksLikeDeployment)) {
                  return {
                    ...t,
                    contractName,
                    contractAddress: contractAddress || t.contractAddress
                  }
                }
                return t
              })
            })
          }

          // Maintain a quick map by address -> name to avoid future "Unknown" entries
          try {
            if (contractAddress) {
              if (!(clientRef.current as any).addressNameMap) {
                ;(clientRef.current as any).addressNameMap = new Map()
              }
              ;(clientRef.current as any).addressNameMap.set(contractAddress.toLowerCase(), contractName)
            }
          } catch {}
        }
      } catch (e) {
        console.warn('Error getting contract info:', e)
        // Fallback: try to extract from transaction
        contractAddress = tx.to || tx.transaction?.to || tx.receipt?.to || tx.contractAddress || 'N/A'
      }

      // Before creating the row, try address-based name mapping
      try {
        const addressMap: Map<string, string> | undefined = (clientRef.current as any)?.addressNameMap
        const addrLower = (contractAddress || '').toLowerCase()
        if (addressMap && addrLower && addressMap.has(addrLower)) {
          contractName = addressMap.get(addrLower) || contractName
        }
      } catch {}

      // Create unique ID using hash and timestamp
      const uniqueId = `${transactionHash}-${Date.now()}-${Math.random().toString(36).substring(7)}`

      const newTransaction: GasTransaction = {
        id: uniqueId,
        functionName,
        gasUsed,
        transactionHash,
        status,
        timestamp: Date.now(),
        contractAddress,
        contractName,
      }

      console.log('Adding transaction to state:', newTransaction)

      setTransactions((prev) => {
        // Check if transaction already exists (same hash)
        const exists = prev.some(t => t.transactionHash === transactionHash)
        if (exists) {
          console.log('Transaction already exists, skipping:', transactionHash)
          return prev
        }
        return [newTransaction, ...prev]
      })

      // If this was a deployment that still shows Unknown, retry shortly to catch terminal name
      if (isDeployment && (contractName === 'Unknown Contract' || !contractName)) {
        const maxAttempts = 20
        let attempt = 0
        const retry = () => {
          attempt += 1
          try {
            const nameMap: Map<string, string> | undefined = (clientRef.current as any)?.contractNameMap
            const pendings: Array<{ name: string; timestamp: number }> = (clientRef.current as any)?.pendingContractNames || []
            const addrMap: Map<string, string> | undefined = (clientRef.current as any)?.addressNameMap
            let newName: string | undefined
            if (nameMap && transactionHash) {
              newName = nameMap.get(transactionHash.toLowerCase())
            }
            if (!newName && pendings.length > 0) {
              const mostRecent = pendings[pendings.length - 1]
              if (Date.now() - mostRecent.timestamp < 30000) newName = mostRecent.name
            }
            if (!newName && addrMap && contractAddress) {
              newName = addrMap.get(contractAddress.toLowerCase())
            }
            if (newName) {
              setTransactions(prev => prev.map(t => t.transactionHash === transactionHash && t.contractName === 'Unknown Contract' ? { ...t, contractName: newName! } : t))
              return
            }
          } catch {}
          if (attempt < maxAttempts) setTimeout(retry, 500)
        }
        setTimeout(retry, 300)
      }
    } catch (error) {
      console.error('Error handling transaction:', error)
    }
  }, [getFunctionName, getContractInfo, parseGasValue])

  const handleClear = useCallback(() => {
    setTransactions([])
  }, [])

  if (!connected) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 p-8 flex items-center justify-center">
        <div className="bg-white rounded-lg shadow-lg p-8 max-w-md w-full text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mx-auto mb-4"></div>
          <h2 className="text-xl font-semibold text-gray-800 mb-2">Waiting for Remix connection...</h2>
          <p className="text-sm text-gray-600">
            Please make sure Remix IDE is running and the plugin is connected.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 p-4 md:p-6">
      <div className="max-w-7xl mx-auto">
        <GasTable transactions={transactions} onClear={handleClear} />
      </div>
    </div>
  )
}

export default App

