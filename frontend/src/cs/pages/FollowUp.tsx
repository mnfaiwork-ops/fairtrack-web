import { useState } from 'react'
import ScheduleListPage from './ScheduleListPage'
import WinbackTab from '../components/WinbackTab'
import { SectionTabs } from '../components/ListFilters'

export default function FollowUp() {
  const [activeTab, setActiveTab] = useState<'jadwal' | 'winback'>('jadwal')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <SectionTabs
        tabs={[
          { key: 'jadwal' as const, label: 'Jadwal', cp: 'CP1–CP5' },
          { key: 'winback' as const, label: 'Winback', cp: 'CP6' },
        ]}
        active={activeTab}
        onChange={setActiveTab}
      />

      {activeTab === 'jadwal' && (
        <ScheduleListPage
          table="follow_ups"
          headerNote="Follow up untuk repeat customer. CP1 Day 0, CP2 Day 15, CP3 Day 30 (broadcast EverPro/Kirimdev), CP4 5 hari dan CP5 9 hari setelah broadcast CP3."
          showOrganicContact={true}
        />
      )}

      {activeTab === 'winback' && <WinbackTab />}
    </div>
  )
}
