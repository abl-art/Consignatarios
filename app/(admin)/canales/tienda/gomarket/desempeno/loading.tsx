export default function Loading() {
  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto space-y-6 animate-pulse" aria-busy="true">
      <div className="h-7 w-64 bg-gray-200 rounded" />
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 h-80 bg-white rounded-xl border border-gray-200" />
        <div className="h-80 bg-white rounded-xl border border-gray-200" />
      </div>
      <div className="h-64 bg-white rounded-xl border border-gray-200" />
    </div>
  )
}
