import ScheduleListPage from './ScheduleListPage'

// Tab Winback (CP6) menyusul bersama analitik CLTV.
export default function FollowUp() {
  return (
    <ScheduleListPage
      table="follow_ups"
      headerNote="Follow up untuk repeat customer. CP1 Day 0, CP2 Day 15, CP3 Day 30 (broadcast EverPro/Kirimdev), CP4 5 hari dan CP5 9 hari setelah broadcast CP3."
      showOrganicContact={true}
    />
  )
}
