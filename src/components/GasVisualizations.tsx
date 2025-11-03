import React, { useMemo, useState, useEffect, useRef } from 'react'
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  AreaChart,
  Area
} from 'recharts'
import type { GasTransaction } from '../remixClient'

interface GasVisualizationsProps {
  transactions: GasTransaction[]
}

export const GasVisualizations: React.FC<GasVisualizationsProps> = ({ transactions }) => {
  // Professional, muted color palette
  const COLORS = ['#6366f1', '#8b5cf6', '#06b6d4', '#ec4899', '#10b981', '#f59e0b', '#64748b', '#14b8a6']

  // Unique contracts for filtering
  const allContracts = useMemo(() => {
    const set = new Set<string>()
    transactions.forEach(t => set.add(t.contractName || 'Unknown Contract'))
    return ['All Contracts', ...Array.from(set).sort()]
  }, [transactions])

  const [selectedContracts, setSelectedContracts] = useState<string[]>(['All Contracts'])
  const [showContractMenu, setShowContractMenu] = useState(false)
  const [showChartMenu, setShowChartMenu] = useState(false)

  // Which charts to show
  const [visibleCharts, setVisibleCharts] = useState<{ functions: boolean; pie: boolean; timeline: boolean; comparison: boolean}>(
    { functions: true, pie: true, timeline: true, comparison: true }
  )

  // Close menus on outside click
  const contractMenuRef = useRef<HTMLDivElement | null>(null)
  const chartMenuRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (contractMenuRef.current && !contractMenuRef.current.contains(e.target as Node)) {
        setShowContractMenu(false)
      }
      if (chartMenuRef.current && !chartMenuRef.current.contains(e.target as Node)) {
        setShowChartMenu(false)
      }
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [])

  const filteredTransactions = useMemo(() => {
    const wantsAll = selectedContracts.length === 0 || selectedContracts.includes('All Contracts')
    if (wantsAll) return transactions
    const set = new Set(selectedContracts)
    return transactions.filter(t => set.has(t.contractName))
  }, [transactions, selectedContracts])

  // Prepare data for function gas usage bar chart
  const functionGasData = useMemo(() => {
    const functionMap = new Map<string, { total: number; count: number }>()
    
    filteredTransactions.forEach(tx => {
      const funcName = tx.functionName || 'Unknown'
      if (!functionMap.has(funcName)) {
        functionMap.set(funcName, { total: 0, count: 0 })
      }
      const data = functionMap.get(funcName)!
      data.total += tx.gasUsed
      data.count += 1
    })
    
    return Array.from(functionMap.entries())
      .map(([name, data]) => ({
        function: name.length > 20 ? name.substring(0, 20) + '...' : name,
        fullName: name,
        gasUsed: data.total,
        avgGas: Math.round(data.total / data.count),
        count: data.count
      }))
      .sort((a, b) => b.gasUsed - a.gasUsed)
      .slice(0, 10) // Top 10 functions
  }, [filteredTransactions])

  // Prepare data for gas usage over time
  const timeSeriesData = useMemo(() => {
    return filteredTransactions
      .slice()
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((tx, index) => ({
        index: index + 1,
        time: new Date(tx.timestamp).toLocaleTimeString('en-US', { 
          hour: '2-digit', 
          minute: '2-digit', 
          second: '2-digit' 
        }),
        gasUsed: tx.gasUsed,
        function: tx.functionName || 'Unknown',
        contract: tx.contractName
      }))
  }, [filteredTransactions])

  // Prepare data for contract gas distribution pie chart
  const contractDistributionData = useMemo(() => {
    const contractMap = new Map<string, number>()
    
    filteredTransactions.forEach(tx => {
      const contractName = tx.contractName || 'Unknown Contract'
      contractMap.set(contractName, (contractMap.get(contractName) || 0) + tx.gasUsed)
    })
    
    return Array.from(contractMap.entries()).map(([name, gas]) => ({
      name: name.length > 15 ? name.substring(0, 15) + '...' : name,
      fullName: name,
      value: gas
    }))
  }, [filteredTransactions])

  // Prepare data for contract comparison
  const contractComparisonData = useMemo(() => {
    const contractMap = new Map<string, { total: number; count: number; avg: number }>()
    
    filteredTransactions.forEach(tx => {
      const contractName = tx.contractName || 'Unknown Contract'
      if (!contractMap.has(contractName)) {
        contractMap.set(contractName, { total: 0, count: 0, avg: 0 })
      }
      const data = contractMap.get(contractName)!
      data.total += tx.gasUsed
      data.count += 1
    })
    
    return Array.from(contractMap.entries()).map(([name, data]) => ({
      contract: name.length > 15 ? name.substring(0, 15) + '...' : name,
      fullName: name,
      totalGas: data.total,
      avgGas: Math.round(data.total / data.count),
      transactionCount: data.count
    }))
  }, [filteredTransactions])

  // Calculate total statistics
  const stats = useMemo(() => {
    const total = filteredTransactions.reduce((sum, tx) => sum + tx.gasUsed, 0)
    const avg = filteredTransactions.length > 0 ? Math.round(total / filteredTransactions.length) : 0
    const max = filteredTransactions.length > 0 ? Math.max(...filteredTransactions.map(tx => tx.gasUsed)) : 0
    const min = filteredTransactions.length > 0 ? Math.min(...filteredTransactions.map(tx => tx.gasUsed)) : 0
    
    return { total, avg, max, min, count: filteredTransactions.length }
  }, [filteredTransactions])

  if (transactions.length === 0) {
    return (
      <div className="bg-white rounded-lg shadow-lg p-8 text-center text-gray-500">
        <p className="text-lg">No data available for visualization</p>
        <p className="text-sm mt-2">Execute some transactions to see beautiful charts!</p>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* Controls */}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative" ref={contractMenuRef}>
          <button onClick={() => setShowContractMenu(v => !v)} className="px-3 py-2 text-sm border border-gray-200 rounded-md bg-white hover:bg-gray-50 transition-all">
            {selectedContracts.includes('All Contracts') || selectedContracts.length === 0 ? 'All Contracts' : `${selectedContracts.length} contract(s)`}
          </button>
          {showContractMenu && (
            <div className="absolute z-10 mt-2 w-64 bg-white border border-gray-200 rounded-md shadow-lg p-2 max-h-64 overflow-auto">
              <label className="flex items-center gap-2 px-2 py-1 text-sm cursor-pointer hover:bg-gray-50 rounded">
                <input
                  type="checkbox"
                  checked={selectedContracts.includes('All Contracts')}
                  onChange={(e) => {
                    if (e.target.checked) setSelectedContracts(['All Contracts'])
                    else setSelectedContracts([])
                  }}
                />
                All Contracts
              </label>
              <div className="my-1 h-px bg-gray-100" />
              {allContracts.filter(c => c !== 'All Contracts').map(name => {
                const checked = selectedContracts.includes('All Contracts') ? false : selectedContracts.includes(name)
                return (
                  <label key={name} className="flex items-center gap-2 px-2 py-1 text-sm cursor-pointer hover:bg-gray-50 rounded">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setSelectedContracts(prev => {
                          if (e.target.checked) {
                            const next = prev.includes('All Contracts') ? [] : [...prev]
                            if (!next.includes(name)) next.push(name)
                            return next
                          } else {
                            return prev.filter(n => n !== name)
                          }
                        })
                      }}
                    />
                    {name}
                  </label>
                )
              })}
            </div>
          )}
        </div>
        <div className="relative" ref={chartMenuRef}>
          <button onClick={() => setShowChartMenu(v => !v)} className="px-3 py-2 text-sm border border-gray-200 rounded-md bg-white hover:bg-gray-50 transition-all">
            Select Charts
          </button>
          {showChartMenu && (
            <div className="absolute z-10 mt-2 w-56 bg-white border border-gray-200 rounded-md shadow-lg p-2">
              {[
                { key: 'functions', label: 'Top Functions (Bar)' },
                { key: 'pie', label: 'Contract Distribution (Pie)' },
                { key: 'timeline', label: 'Timeline (Area)' },
                { key: 'comparison', label: 'Contract Comparison (Bars)' },
              ].map(item => (
                <label key={item.key} className="flex items-center gap-2 px-2 py-1 text-sm cursor-pointer hover:bg-gray-50 rounded">
                  <input
                    type="checkbox"
                    checked={visibleCharts[item.key as keyof typeof visibleCharts]}
                    onChange={(e) => setVisibleCharts(v => ({ ...v, [item.key]: e.target.checked }))}
                  />
                  {item.label}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
      {/* Statistics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white border border-gray-200 rounded-lg p-5 shadow-sm hover:shadow-md hover:scale-[1.02] transition-all duration-300 animate-fade-in" style={{ animationDelay: '0ms' }}>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-1">Total Gas Used</div>
              <div className="text-2xl font-semibold text-gray-900">{stats.total.toLocaleString()}</div>
            </div>
            <div className="w-12 h-12 rounded-lg bg-blue-50 flex items-center justify-center group-hover:scale-110 transition-transform duration-300 animate-pulse-subtle">
              <svg className="w-6 h-6 text-blue-600 group-hover:scale-110 transition-transform duration-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
              </svg>
            </div>
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-lg p-5 shadow-sm hover:shadow-md hover:scale-[1.02] transition-all duration-300 animate-fade-in" style={{ animationDelay: '100ms' }}>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-1">Average Gas</div>
              <div className="text-2xl font-semibold text-gray-900">{stats.avg.toLocaleString()}</div>
            </div>
            <div className="w-12 h-12 rounded-lg bg-indigo-50 flex items-center justify-center group-hover:scale-110 transition-transform duration-300 animate-pulse-subtle" style={{ animationDelay: '200ms' }}>
              <svg className="w-6 h-6 text-indigo-600 group-hover:scale-110 transition-transform duration-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
              </svg>
            </div>
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-lg p-5 shadow-sm hover:shadow-md hover:scale-[1.02] transition-all duration-300 animate-fade-in" style={{ animationDelay: '200ms' }}>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-1">Max Gas</div>
              <div className="text-2xl font-semibold text-gray-900">{stats.max.toLocaleString()}</div>
            </div>
            <div className="w-12 h-12 rounded-lg bg-rose-50 flex items-center justify-center group-hover:scale-110 transition-transform duration-300 animate-pulse-subtle" style={{ animationDelay: '400ms' }}>
              <svg className="w-6 h-6 text-rose-600 group-hover:scale-110 transition-transform duration-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
              </svg>
            </div>
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-lg p-5 shadow-sm hover:shadow-md hover:scale-[1.02] transition-all duration-300 animate-fade-in" style={{ animationDelay: '300ms' }}>
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-gray-500 uppercase tracking-wider mb-1">Transactions</div>
              <div className="text-2xl font-semibold text-gray-900">{stats.count}</div>
            </div>
            <div className="w-12 h-12 rounded-lg bg-emerald-50 flex items-center justify-center group-hover:scale-110 transition-transform duration-300 animate-pulse-subtle" style={{ animationDelay: '600ms' }}>
              <svg className="w-6 h-6 text-emerald-600 group-hover:scale-110 transition-transform duration-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
              </svg>
            </div>
          </div>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Function Gas Usage Bar Chart */}
        {visibleCharts.functions && (
        <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-6 hover:shadow-md transition-all duration-300 animate-fade-in-up">
          <div className="mb-6">
            <h3 className="text-base font-semibold text-gray-900 mb-1">
              Top Functions by Gas Usage
            </h3>
            <p className="text-xs text-gray-500">Functions consuming the most gas</p>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={functionGasData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis 
                dataKey="function" 
                angle={-45}
                textAnchor="end"
                height={80}
                fontSize={11}
                stroke="#64748b"
                tick={{ fill: '#64748b' }}
              />
              <YAxis 
                label={{ value: 'Gas Used', angle: -90, position: 'insideLeft', style: { textAnchor: 'middle', fill: '#64748b' } }}
                fontSize={11}
                stroke="#64748b"
                tick={{ fill: '#64748b' }}
              />
              <Tooltip 
                formatter={(value: number, name: string, props: any) => [
                  `${value.toLocaleString()} gas (${props.payload.avgGas.toLocaleString()} avg)`,
                  'Gas Used'
                ]}
                labelFormatter={(label, payload) => 
                  payload && payload[0] ? payload[0].payload.fullName : label
                }
              />
              <Bar dataKey="gasUsed" fill="#6366f1" radius={[4, 4, 0, 0]}>
                {functionGasData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        )}

        {/* Contract Gas Distribution Pie Chart */}
        {visibleCharts.pie && (
        <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-6 hover:shadow-md transition-all duration-300 animate-fade-in-up" style={{ animationDelay: '150ms' }}>
          <div className="mb-6">
            <h3 className="text-base font-semibold text-gray-900 mb-1">
              Gas Distribution by Contract
            </h3>
            <p className="text-xs text-gray-500">Proportional gas usage across contracts</p>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <PieChart>
              <Pie
                data={contractDistributionData}
                cx="50%"
                cy="50%"
                labelLine={false}
                label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                outerRadius={100}
                fill="#8884d8"
                dataKey="value"
              >
                {contractDistributionData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                ))}
              </Pie>
              <Tooltip 
                formatter={(value: number) => `${value.toLocaleString()} gas`}
              />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </div>
        )}

        {/* Gas Usage Over Time Area Chart */}
        {visibleCharts.timeline && (
        <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-6 lg:col-span-2 hover:shadow-md transition-all duration-300 animate-fade-in-up" style={{ animationDelay: '300ms' }}>
          <div className="mb-6">
            <h3 className="text-base font-semibold text-gray-900 mb-1">
              Gas Usage Timeline
            </h3>
            <p className="text-xs text-gray-500">Gas consumption over transaction sequence</p>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <AreaChart data={timeSeriesData}>
              <defs>
                <linearGradient id="colorGas" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#6366f1" stopOpacity={0.6}/>
                  <stop offset="95%" stopColor="#6366f1" stopOpacity={0.05}/>
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis 
                dataKey="index" 
                label={{ value: 'Transaction Number', position: 'insideBottom', offset: -5, style: { fill: '#64748b' } }}
                fontSize={11}
                stroke="#64748b"
                tick={{ fill: '#64748b' }}
              />
              <YAxis 
                label={{ value: 'Gas Used', angle: -90, position: 'insideLeft', style: { textAnchor: 'middle', fill: '#64748b' } }}
                fontSize={11}
                stroke="#64748b"
                tick={{ fill: '#64748b' }}
              />
              <Tooltip 
                formatter={(value: number) => [`${value.toLocaleString()} gas`, 'Gas Used']}
                labelFormatter={(label, payload) => 
                  payload && payload[0] ? `Transaction #${payload[0].payload.index} - ${payload[0].payload.time}` : label
                }
              />
              <Area 
                type="monotone" 
                dataKey="gasUsed" 
                stroke="#6366f1" 
                strokeWidth={2}
                fillOpacity={1} 
                fill="url(#colorGas)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        )}

        {/* Contract Comparison Bar Chart */}
        {visibleCharts.comparison && (
        <div className="bg-white border border-gray-200 rounded-lg shadow-sm p-6 lg:col-span-2 hover:shadow-md transition-all duration-300 animate-fade-in-up" style={{ animationDelay: '450ms' }}>
          <div className="mb-6">
            <h3 className="text-base font-semibold text-gray-900 mb-1">
              Contract Comparison
            </h3>
            <p className="text-xs text-gray-500">Total and average gas usage by contract</p>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={contractComparisonData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis 
                dataKey="contract" 
                angle={-45}
                textAnchor="end"
                height={80}
                fontSize={11}
                stroke="#64748b"
                tick={{ fill: '#64748b' }}
              />
              <YAxis 
                label={{ value: 'Gas Used', angle: -90, position: 'insideLeft', style: { textAnchor: 'middle', fill: '#64748b' } }}
                fontSize={11}
                stroke="#64748b"
                tick={{ fill: '#64748b' }}
              />
              <Tooltip 
                formatter={(value: number, name: string) => [
                  `${value.toLocaleString()} gas`,
                  name === 'totalGas' ? 'Total Gas' : 'Average Gas'
                ]}
                labelFormatter={(label, payload) => 
                  payload && payload[0] ? payload[0].payload.fullName : label
                }
              />
              <Legend />
              <Bar dataKey="totalGas" fill="#6366f1" name="Total Gas" radius={[4, 4, 0, 0]} />
              <Bar dataKey="avgGas" fill="#06b6d4" name="Average Gas" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        )}
      </div>
    </div>
  )
}
