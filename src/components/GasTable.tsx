import React, { useState, useMemo } from 'react'
import type { GasTransaction } from '../remixClient'
import { GasVisualizations } from './GasVisualizations'

interface GasTableProps {
  transactions: GasTransaction[]
  onClear: () => void
}

interface ContractGroup {
  name: string
  address: string
  transactions: GasTransaction[]
  totalGas: number
  avgGas: number
}

export const GasTable: React.FC<GasTableProps> = ({ transactions, onClear }) => {
  const [selectedContract, setSelectedContract] = useState<string>('all')
  const [expandedContracts, setExpandedContracts] = useState<Set<string>>(new Set())
  const [showVisualizations, setShowVisualizations] = useState<boolean>(true)

  // Auto-expand contracts when they first appear (only if there are 1-2 contracts)
  React.useEffect(() => {
    const contractGroups = new Map<string, GasTransaction[]>()
    transactions.forEach(tx => {
      const key = tx.contractName || 'Unknown Contract'
      if (!contractGroups.has(key)) {
        contractGroups.set(key, [])
      }
      contractGroups.get(key)!.push(tx)
    })
    
    // Auto-expand if 1-2 contracts (makes sense to show them immediately)
    if (contractGroups.size > 0 && contractGroups.size <= 2) {
      setExpandedContracts(prev => {
        // Only add new contracts, don't remove existing ones
        const newSet = new Set(prev)
        contractGroups.keys().forEach(key => newSet.add(key))
        return newSet
      })
    }
  }, [transactions.length]) // Only run when transaction count changes

  const formatGas = (gas: number): string => {
    return gas.toLocaleString()
  }

  const formatHash = (hash: string): string => {
    if (!hash) return 'N/A'
    return `${hash.substring(0, 10)}...${hash.substring(hash.length - 8)}`
  }

  const formatAddress = (address: string): string => {
    if (!address || address === 'N/A') return 'N/A'
    if (address.length <= 14) return address
    return `${address.substring(0, 8)}...${address.substring(address.length - 6)}`
  }

  const getStatusBadge = (status: string) => {
    const baseClasses = 'px-2 py-0.5 rounded text-xs font-medium'
    switch (status) {
      case 'success':
        return `${baseClasses} bg-emerald-50 text-emerald-700 border border-emerald-200`
      case 'error':
        return `${baseClasses} bg-rose-50 text-rose-700 border border-rose-200`
      case 'pending':
        return `${baseClasses} bg-amber-50 text-amber-700 border border-amber-200`
      default:
        return `${baseClasses} bg-gray-50 text-gray-700 border border-gray-200`
    }
  }

  const getRowColor = (gasUsed: number): string => {
    if (gasUsed > 100000) return 'bg-rose-50/30 hover:bg-rose-50/50 border-l-2 border-rose-300'
    if (gasUsed > 50000) return 'bg-amber-50/30 hover:bg-amber-50/50 border-l-2 border-amber-300'
    return 'bg-white hover:bg-gray-50/50 border-l-2 border-transparent'
  }

  // Group transactions by contract
  const contractGroups = useMemo(() => {
    const groups = new Map<string, ContractGroup>()
    
    transactions.forEach(tx => {
      const contractKey = tx.contractName || 'Unknown Contract'
      
      if (!groups.has(contractKey)) {
        groups.set(contractKey, {
          name: tx.contractName,
          address: tx.contractAddress,
          transactions: [],
          totalGas: 0,
          avgGas: 0
        })
      }
      
      const group = groups.get(contractKey)!
      group.transactions.push(tx)
      group.totalGas += tx.gasUsed
    })
    
    // Calculate averages and sort by name
    const groupsArray = Array.from(groups.values()).map(group => ({
      ...group,
      avgGas: Math.round(group.totalGas / group.transactions.length)
    }))
    
    return groupsArray.sort((a, b) => a.name.localeCompare(b.name))
  }, [transactions])

  // Filter contract groups by selected contract
  const filteredGroups = useMemo(() => {
    if (selectedContract === 'all') {
      return contractGroups
    }
    return contractGroups.filter(group => group.name === selectedContract)
  }, [contractGroups, selectedContract])

  // Get unique contracts for filter dropdown
  const uniqueContracts = useMemo(() => {
    return contractGroups.map(group => ({
      name: group.name,
      address: group.address
    }))
  }, [contractGroups])

  // Toggle contract group expansion
  const toggleContract = (contractName: string) => {
    setExpandedContracts(prev => {
      const newSet = new Set(prev)
      if (newSet.has(contractName)) {
        newSet.delete(contractName)
      } else {
        newSet.add(contractName)
      }
      return newSet
    })
  }

  // Expand/collapse all
  const toggleAll = () => {
    if (expandedContracts.size === filteredGroups.length) {
      setExpandedContracts(new Set())
    } else {
      setExpandedContracts(new Set(filteredGroups.map(g => g.name)))
    }
  }

  const getContractBadgeColor = (contractName: string): string => {
    // Generate a consistent, subtle color based on contract name
    const colors = [
      'bg-slate-100 text-slate-700 border-slate-200',
      'bg-zinc-100 text-zinc-700 border-zinc-200',
      'bg-gray-100 text-gray-700 border-gray-200',
      'bg-stone-100 text-stone-700 border-stone-200',
    ]
    let hash = 0
    for (let i = 0; i < contractName.length; i++) {
      hash = contractName.charCodeAt(i) + ((hash << 5) - hash)
    }
    const index = Math.abs(hash) % colors.length
    return colors[index]
  }

  return (
    <div className="w-full">
      <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-6">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4 pb-6 border-b border-gray-200">
          <div>
            <h2 className="text-2xl font-semibold text-gray-900 tracking-tight">Gas Profiler</h2>
            <p className="text-sm text-gray-500 mt-1.5 font-normal">
              Monitor and analyze gas consumption across your contracts
            </p>
          </div>
          <div className="flex gap-2.5 items-center flex-wrap">
            <button
              onClick={() => setShowVisualizations(!showVisualizations)}
              className={`px-4 py-2 rounded-md transition-all duration-300 text-sm font-medium border active:scale-95 ${
                showVisualizations 
                  ? 'bg-gray-900 text-white border-gray-900 hover:bg-gray-800 hover:shadow-lg' 
                  : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50 hover:border-gray-400'
              }`}
            >
              {showVisualizations ? 'Hide Charts' : 'Show Charts'}
            </button>
            {uniqueContracts.length > 1 && (
              <select
                value={selectedContract}
                onChange={(e) => setSelectedContract(e.target.value)}
                className="px-4 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent text-sm font-medium text-gray-700 bg-white hover:border-gray-400 transition-colors"
              >
                <option value="all">All Contracts ({transactions.length})</option>
                {uniqueContracts.map((contract, idx) => (
                  <option key={idx} value={contract.name}>
                    {contract.name} ({transactions.filter(tx => tx.contractName === contract.name).length})
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={onClear}
              className="px-4 py-2 bg-white text-gray-700 border border-gray-300 rounded-md hover:bg-gray-50 hover:border-gray-400 active:scale-95 transition-all duration-300 text-sm font-medium"
            >
              Clear Data
            </button>
          </div>
        </div>

        {/* Visualizations Section */}
        {showVisualizations && transactions.length > 0 && (
          <div className="mb-8">
            <GasVisualizations transactions={transactions} />
          </div>
        )}

        {transactions.length === 0 ? (
          <div className="text-center py-12 text-gray-500">
            <p className="text-lg">No transactions recorded yet.</p>
            <p className="text-sm mt-2">Execute a contract function to see gas usage here.</p>
          </div>
        ) : filteredGroups.length === 0 ? (
          <div className="text-center py-12 text-gray-500">
            <p className="text-lg">No transactions found for the selected filter.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredGroups.length > 1 && (
              <div className="flex justify-end mb-3">
                <button
                  onClick={toggleAll}
                  className="text-xs text-gray-600 hover:text-gray-900 font-medium uppercase tracking-wide transition-all duration-200 hover:scale-105 active:scale-95"
                >
                  {expandedContracts.size === filteredGroups.length ? 'Collapse All' : 'Expand All'}
                </button>
              </div>
            )}
            {filteredGroups.map((group) => {
              const isExpanded = expandedContracts.has(group.name)
              const borderColor = 'border-gray-200'
              
              return (
                <div
                  key={group.name}
                  className={`border ${borderColor} rounded-lg bg-white hover:border-gray-300 transition-all duration-300 overflow-hidden animate-fade-in hover:shadow-md`}
                  style={{ animationDelay: `${group.transactions.length * 50}ms` }}
                >
                  {/* Contract Header */}
                  <button
                    onClick={() => toggleContract(group.name)}
                    className="w-full px-5 py-4 bg-white hover:bg-gray-50 transition-all duration-200 flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-3 flex-1">
                      <svg
                        className={`w-4 h-4 text-gray-400 transform transition-all duration-300 group-hover:text-gray-600 ${isExpanded ? 'rotate-90' : ''}`}
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                      <span className={`text-sm px-2.5 py-1 rounded border font-medium transition-all duration-200 group-hover:scale-105 ${getContractBadgeColor(group.name)}`}>
                        {group.name}
                      </span>
                      <span className="text-xs text-gray-500 font-mono transition-colors duration-200 group-hover:text-gray-700">
                        {formatAddress(group.address)}
                      </span>
                    </div>
                    <div className="flex items-center gap-5 text-xs text-gray-600">
                      <span>{group.transactions.length} txns</span>
                      <span>Total: <span className="font-semibold text-gray-900">{formatGas(group.totalGas)}</span></span>
                      <span>Avg: <span className="font-semibold text-gray-900">{formatGas(group.avgGas)}</span></span>
                    </div>
                  </button>

                  {/* Contract Transactions */}
                  {isExpanded && (
                    <div className="border-t border-gray-100 animate-fade-in">
                      <div className="overflow-x-auto">
                        <table className="min-w-full divide-y divide-gray-100">
                          <thead className="bg-gray-50/50">
                            <tr>
                              <th className="px-5 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                                Function Name
                              </th>
                              <th className="px-5 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                                Gas Used
                              </th>
                              <th className="px-5 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                                Transaction Hash
                              </th>
                              <th className="px-5 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider">
                                Status
                              </th>
                            </tr>
                          </thead>
                          <tbody className="bg-white divide-y divide-gray-100">
                            {group.transactions.map((tx, idx) => (
                              <tr
                                key={tx.id}
                                className={`${getRowColor(tx.gasUsed)} transition-all duration-300 hover:bg-gray-50 animate-slide-in-right group`}
                                style={{ animationDelay: `${idx * 50}ms` }}
                              >
                                <td className="px-5 py-3.5 whitespace-nowrap">
                                  <div className="text-sm font-medium text-gray-900 transition-colors duration-200 group-hover:text-gray-700">
                                    {tx.functionName || 'Unknown'}
                                  </div>
                                </td>
                                <td className="px-5 py-3.5 whitespace-nowrap">
                                  <div className="text-sm font-semibold text-gray-900 transition-transform duration-200 group-hover:scale-105 inline-block">
                                    {formatGas(tx.gasUsed)}
                                  </div>
                                </td>
                                <td className="px-5 py-3.5 whitespace-nowrap">
                                  <div className="text-sm text-gray-500 font-mono transition-colors duration-200 group-hover:text-gray-700">
                                    {formatHash(tx.transactionHash)}
                                  </div>
                                </td>
                                <td className="px-5 py-3.5 whitespace-nowrap">
                                  <span className={`${getStatusBadge(tx.status)} transition-all duration-200 hover:scale-105 inline-block`}>
                                    {tx.status}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      <footer className="mt-6 text-center text-sm text-gray-500">
        Built by Vansh 🚀
      </footer>
    </div>
  )
}

