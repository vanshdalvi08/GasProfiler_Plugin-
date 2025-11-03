import { createClient } from '@remixproject/plugin-webview'
import { PluginClient } from '@remixproject/plugin'
import type { Api, RemixApi } from '@remixproject/plugin-utils'

export interface GasTransaction {
  id: string
  functionName: string
  gasUsed: number
  transactionHash: string
  status: 'success' | 'error' | 'pending'
  timestamp: number
  contractAddress: string
  contractName: string
}

export interface CompilationResult {
  contracts: {
    [key: string]: {
      [contractName: string]: {
        abi: any[]
        evm?: {
          bytecode?: {
            object?: string
          }
        }
      }
    }
  }
}

export class RemixClient {
  private client: any = null
  private connected: boolean = false
  private contracts: Map<string, any[]> = new Map()

  async connect(): Promise<void> {
    try {
      // Create a PluginClient first
      const baseClient = new PluginClient({
        name: 'gasProfiler',
        displayName: 'Gas Profiler',
      })
      
      // Use createClient to connect it to Remix webview
      this.client = createClient(baseClient)
      
      // Set connected immediately - don't wait for onload
      this.connected = true
      this.setupListeners()
      
      // Wait for Remix to be ready (non-blocking)
      this.client.onload()
        .then(() => {
          console.log('Remix client loaded successfully')
          // Connection is already set up, listeners are already attached
        })
        .catch((error: any) => {
          console.warn('onload error, but continuing:', error)
          // Continue anyway - connection might still work
        })
      
    } catch (error) {
      console.error('Failed to create Remix client:', error)
      // Set connected anyway - the plugin frame should still work
      this.connected = true
      setTimeout(() => {
        this.setupListeners()
      }, 500)
    }
  }

  private setupListeners(): void {
    if (!this.client) return

    // Listen to compilation results to get contract ABI
    try {
      this.client.solidity.on('compilationFinished', async (fileName: string, source: any, languageVersion: string, data: CompilationResult) => {
        if (data && data.contracts) {
          for (const [file, contracts] of Object.entries(data.contracts)) {
            for (const [contractName, contractData] of Object.entries(contracts)) {
              if (contractData.abi) {
                const fullName = `${file}:${contractName}`
                this.contracts.set(fullName, contractData.abi)
              }
            }
          }
        }
      })
    } catch (e) {
      console.warn('Could not setup solidity listener:', e)
    }
  }

  isConnected(): boolean {
    return this.connected
  }

  getContractAbi(contractName: string): any[] | undefined {
    return this.contracts.get(contractName)
  }

  async call(plugin: string, method: string, ...args: any[]): Promise<any> {
    if (!this.client || !this.connected) {
      throw new Error('Client not connected')
    }
    return await this.client.call(plugin, method, ...args)
  }

  async getCompilationResult(): Promise<CompilationResult | null> {
    try {
      if (!this.connected) return null
      const result = await this.call('compiler', 'getCompilationResult')
      return result
    } catch (error: any) {
      // Compiler might not be registered or available - this is fine
      if (error?.message?.includes('not registered') || error?.message?.includes('compiler')) {
        // Silently ignore - compiler might not be loaded yet
        return null
      }
      console.warn('Error getting compilation result:', error)
      return null
    }
  }

  async getReceipt(transactionHash: string): Promise<any> {
    try {
      if (!this.connected) {
        console.warn('Cannot get receipt: not connected')
        return null
      }
      console.log('Calling udapp.getReceipt with hash:', transactionHash)
      const receipt = await this.call('udapp', 'getReceipt', transactionHash)
      console.log('Receipt received:', receipt)
      
      // Also try alternative methods if receipt is empty
      if (!receipt || (!receipt.gasUsed && !receipt.gas_used)) {
        console.log('Receipt missing gas data, trying alternative methods...')
        // Try eth_getTransactionReceipt if available
        try {
          const ethReceipt = await this.call('udapp', 'call', 'eth_getTransactionReceipt', [transactionHash])
          if (ethReceipt && ethReceipt.gasUsed) {
            console.log('Got receipt via eth_getTransactionReceipt:', ethReceipt)
            return ethReceipt
          }
        } catch (e) {
          console.warn('eth_getTransactionReceipt failed:', e)
        }
      }
      
      return receipt
    } catch (error) {
      console.error('Error getting receipt:', error)
      return null
    }
  }

  on(plugin: string, event: string, callback: (...args: any[]) => void): void {
    if (!this.client) {
      console.warn(`Cannot set up listener for ${plugin}.${event}: client not initialized`)
      return
    }
    
    // Don't block on this.connected - if client exists, try to set up listener
    try {
      console.log(`Setting up listener: ${plugin}.${event}`)
      
      // Try method 1: plugin-specific on method
      if (this.client[plugin] && typeof this.client[plugin].on === 'function') {
        this.client[plugin].on(event, callback)
        console.log(`Listener attached via ${plugin}.on()`)
        return
      }
      
      // Try method 2: use call with 'on' method
      if (typeof this.client.call === 'function') {
        try {
          this.client.call(plugin, 'on', event, callback)
          console.log(`Listener attached via client.call()`)
          return
        } catch (e) {
          console.warn('client.call method failed:', e)
        }
      }
      
      // Try method 3: global on method
      if (this.client.on && typeof this.client.on === 'function') {
        this.client.on(plugin, event, callback)
        console.log(`Listener attached via global on()`)
        return
      }
      
      console.warn(`Could not set up listener for ${plugin}.${event} - no suitable method found`)
    } catch (e) {
      console.warn(`Could not set up listener for ${plugin}.${event}:`, e)
    }
  }

  off(plugin: string, event: string, callback: (...args: any[]) => void): void {
    if (!this.client || !this.connected) return
    try {
      if (this.client[plugin] && typeof this.client[plugin].off === 'function') {
        this.client[plugin].off(event, callback)
      } else {
        // Fallback: use global off method if available
        this.client.off && this.client.off(plugin, event, callback)
      }
    } catch (e) {
      console.warn(`Could not remove listener for ${plugin}.${event}:`, e)
    }
  }

  onTransactionExecuted(callback: (tx: any) => void): () => void {
    const handler = async (tx: any) => {
      callback(tx)
    }
    this.on('udapp', 'transactionExecuted', handler)
    return () => this.off('udapp', 'transactionExecuted', handler)
  }

  getClient(): any {
    return this.client
  }

  async listenToTransactions(callback: (tx: any) => void): Promise<void> {
    if (!this.client) {
      console.warn('Client not available for listening to transactions')
      return
    }
    
    console.log('Attempting to listen to transactions...')
    console.log('Client structure:', {
      hasClient: !!this.client,
      hasUdapp: !!this.client.udapp,
      hasOn: typeof this.client.on === 'function',
      clientKeys: Object.keys(this.client)
    })
    
    // Try direct access
    try {
      if (this.client.udapp && typeof this.client.udapp.on === 'function') {
        this.client.udapp.on('transactionExecuted', callback)
        console.log('✓ Direct udapp.on listener attached')
      }
    } catch (e) {
      console.warn('Direct udapp listener failed:', e)
    }
    
    // Try via our on method
    try {
      this.on('udapp', 'transactionExecuted', callback)
    } catch (e) {
      console.warn('on() method failed:', e)
    }
  }

  async disconnect(): Promise<void> {
    try {
      if (this.client) {
        await this.client.cancelAll()
      }
    } catch (e) {
      // Ignore disconnect errors
    }
    this.connected = false
  }
}

