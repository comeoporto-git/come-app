export default function ReconciliationLoading() {
  return (
    <div className="max-w-4xl px-4 md:px-8 py-6 space-y-6 animate-pulse" role="status" aria-label="A carregar reconciliação">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`h-20 bg-white rounded-2xl border border-gray-100 ${i === 2 ? "col-span-2 md:col-span-1" : ""}`} />
        ))}
      </div>
      <div className="h-10 bg-white rounded-xl border border-gray-100" />
      <div className="bg-white rounded-2xl border border-gray-100 divide-y divide-gray-100">
        {Array.from({ length: 8 }, (_, i) => <div key={i} className="h-16" />)}
      </div>
    </div>
  );
}
