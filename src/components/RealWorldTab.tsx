export function RealWorldTab() {
  return (
    <div className="flex flex-col gap-3.5 text-[0.75rem] leading-[1.55] text-[#C8C8C3]">
      {/* Card 1: How Dijkstra Runs in Production (OSPF / IS-IS) */}
      <section className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3.5 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[0.8125rem] font-semibold text-[#F0F0EC]">
            1. How Dijkstra Runs in Production (OSPF / IS-IS)
          </h3>
          <span className="font-mono text-[0.625rem] px-1.5 py-0.5 rounded-[4px] bg-[#EB5757]/15 border border-[#EB5757]/40 text-[#EB5757]">
            CONTROL PLANE
          </span>
        </div>

        <ol className="space-y-1 text-[0.71875rem] text-[#AEAEA9] pl-1">
          <li>
            <span className="font-mono text-[#F0F0EC]">Step 1 · Detect:</span> Link failure
            triggers <strong className="text-[#E8E6E1] font-medium">Hello / BFD</strong>{' '}
            liveness timers on adjacent routers.
          </li>
          <li>
            <span className="font-mono text-[#F0F0EC]">Step 2 · Flood:</span>{' '}
            <strong className="text-[#E8E6E1] font-medium">
              Link-State Advertisements (LSAs)
            </strong>{' '}
            flood across the routing area.
          </li>
          <li>
            <span className="font-mono text-[#F0F0EC]">Step 3 · Compute:</span> Each router
            rebuilds its <strong className="text-[#E8E6E1] font-medium">LSDB</strong> and
            executes <strong className="text-[#E8E6E1] font-medium">Dijkstra SPF</strong>.
          </li>
          <li>
            <span className="font-mono text-[#F0F0EC]">Step 4 · Program:</span> New
            next-hops are pushed into the hardware{' '}
            <strong className="text-[#E8E6E1] font-medium">
              FIB (Forwarding Information Base)
            </strong>
            .
          </li>
        </ol>

        <p className="text-[0.6875rem] text-[#9A9A95] border-t border-[#2E2E2C] pt-2">
          Because flooding, SPF hold-down timers, and FIB programming take seconds, real
          networks experience a transient drop window during reconvergence — modeled in this
          lab as the <span className="font-mono text-[#EB5757]">4.0s</span> SPF timer.
        </p>
      </section>

      {/* Card 2: How Q-Routing Maps to Real Systems (SDN + Telemetry) */}
      <section className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3.5 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[0.8125rem] font-semibold text-[#F0F0EC]">
            2. How Q-Routing Maps to Real Systems (SDN + Telemetry)
          </h3>
          <span className="font-mono text-[0.625rem] px-1.5 py-0.5 rounded-[4px] bg-[#4A9EFF]/15 border border-[#4A9EFF]/40 text-[#4A9EFF]">
            DATA vs CONTROL
          </span>
        </div>

        <p className="text-[0.71875rem] text-[#AEAEA9]">
          <strong className="text-[#E8E6E1] font-medium">
            Data Plane vs. Control Plane separation:
          </strong>{' '}
          Hardware switch ASICs (P4 / Open vSwitch) forward packets at line rate in
          nanoseconds and cannot execute RL updates per packet.
        </p>
        <p className="text-[0.71875rem] text-[#AEAEA9]">
          Instead, switches export live queue depth and hop latency via{' '}
          <strong className="text-[#E8E6E1] font-medium">
            In-Band Network Telemetry (INT)
          </strong>{' '}
          or sFlow, while an{' '}
          <strong className="text-[#E8E6E1] font-medium">SDN Controller</strong> (e.g., Ryu,
          ONOS) updates adaptive policies asynchronously and programs revised flow rules back
          to switches.
        </p>
      </section>

      {/* Card 3: Lab-to-Production Mapping Table */}
      <section className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3.5 flex flex-col gap-2">
        <h3 className="text-[0.8125rem] font-semibold text-[#F0F0EC]">
          3. Lab-to-Production Mapping
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[0.6875rem]">
            <thead>
              <tr className="border-b border-[#2E2E2C] text-[#8E8E89] font-mono">
                <th className="py-1.5 pr-2 font-medium">Lab Abstraction</th>
                <th className="py-1.5 pl-2 font-medium">Production Equivalent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#262624]">
              <tr>
                <td className="py-1.5 pr-2 font-mono text-[#F0F0EC]">
                  8-Node Diamond Graph
                </td>
                <td className="py-1.5 pl-2 text-[#AEAEA9]">
                  WAN / Data-Center Leaf-Spine Fabric
                </td>
              </tr>
              <tr>
                <td className="py-1.5 pr-2 font-mono text-[#F0F0EC]">
                  4 Queue Buckets (0–12 pkts)
                </td>
                <td className="py-1.5 pl-2 text-[#AEAEA9]">
                  Switch Egress Buffers &amp; ECN Marks
                </td>
              </tr>
              <tr>
                <td className="py-1.5 pr-2 font-mono text-[#F0F0EC]">
                  Local Q-Table Lookup
                </td>
                <td className="py-1.5 pl-2 text-[#AEAEA9]">
                  SDN Flow Table / Adaptive Traffic Engineering
                </td>
              </tr>
              <tr>
                <td className="py-1.5 pr-2 font-mono text-[#F0F0EC]">
                  4.0s Dijkstra SPF Timer
                </td>
                <td className="py-1.5 pl-2 text-[#AEAEA9]">
                  OSPF Hello/Dead + LSA Flooding + SPF Hold-Down
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Card 4: Honest Scope & Scaling Limits */}
      <section className="rounded-[8px] bg-[#20201E] border border-[#2E2E2C] p-3.5 flex flex-col gap-1.5">
        <h3 className="text-[0.8125rem] font-semibold text-[#F0F0EC]">
          4. Honest Scope &amp; Scaling Limits
        </h3>
        <p className="text-[0.71875rem] text-[#AEAEA9]">
          Tabular Q-learning hits a combinatorial state-space ceiling beyond roughly 10
          routers as per-neighbor queue and latency tuples grow exponentially. For
          production-scale fabrics, systems move to{' '}
          <strong className="text-[#E8E6E1] font-medium">
            Deep RL / Graph Neural Networks (GNNs)
          </strong>{' '}
          or hybrid{' '}
          <strong className="text-[#E8E6E1] font-medium">
            ECMP + Congestion-Aware Traffic Engineering
          </strong>
          .
        </p>
      </section>
    </div>
  );
}
