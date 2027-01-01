# Fills a new Redmine: 12 projects with 1,300 issues, 1,200 versions and 1,200 pages of a wiki.
#
# It runs inside of Redmine, with the settings of its copy. See setup.py.
[GroupAnonymous, GroupNonMember].each(&:load_instance)
Redmine::DefaultData::Loader.load('en')
draw = Random.new(20270101)
pick = ->(list) { list[draw.rand(list.size)] }

User.find_by(login: 'admin')&.update_columns(status: User::STATUS_LOCKED)
ada = User.new(firstname: 'Ada', lastname: 'Berg', mail: 'ada@example.org', language: 'en')
ada.login, ada.password, ada.admin = 'ada', 'tea-and-toast-42', true
ada.save!
User.current = ada
people = %w[Mira\ Silva Tomas\ Novak Ines\ Haas Jakob\ Lindt Lena\ Moreau Omar\ Costa Paula\ Weiss Nils\ Falk].map do |name|
  first, last = name.split
  one = User.new(firstname: first, lastname: last, mail: "#{first.downcase}@example.org", language: 'en')
  one.login, one.password = first.downcase, 'tea-and-toast-42'
  one.tap(&:save!)
end
role = Role.givable.first
names = %w[Shop Warehouse Website Garden Kitchen Van Studio Archive Cellar Market School Harbor]
projects = names.map do |name|
  one = Project.new(name: name, identifier: name.downcase, is_public: true)
  one.trackers = Tracker.all
  one.enabled_module_names = %w[issue_tracking news documents wiki calendar]
  one.save!
  people.each { |who| Member.create!(project: one, principal: who, roles: [role]) }
  one
end
what = ['Dust on', 'New label for', 'Wrong size of', 'Lost', 'Two left of', 'Asked about', 'Paint for', 'Move']
things = ['the shelf', 'a teapot', 'the counter', 'the lamp', 'a crate', 'the stairs', 'the blinds', 'a stool']
towns = %w[Lund Porto Graz Leeds Turin Bergen]
priorities, statuses, trackers = IssuePriority.active.to_a, IssueStatus.where(is_closed: false).to_a, Tracker.all.to_a

ActiveRecord::Base.transaction do
  1200.times do |at|
    due = Date.new(2027, 1, 4) + draw.rand(700) if draw.rand < 0.6
    about = "For #{pick[towns]}, with #{draw.rand(2..90)} boxes."
    Version.create!(project: pick[projects], name: "#{pick[things].split.last.capitalize} #{at + 1}", description: about, effective_date: due)
  end
  1300.times do |at|
    project = pick[projects]
    one = Issue.new(project: project, tracker: pick[trackers], author: ada, priority: pick[priorities])
    one.subject = "#{pick[what]} #{pick[things]}, no. #{at + 1}"
    one.description = "Seen in #{pick[towns]} in week #{draw.rand(1..52)}.\n\nAsk #{pick[people].firstname} for the #{pick[%w[key list box van]]}."
    one.assigned_to = pick[people] if draw.rand < 0.7
    one.due_date = Date.new(2027, 2, 1) + draw.rand(300) if draw.rand < 0.5
    one.start_date = Date.new(2027, 1, 1)
    one.save!
    one.update_columns(status_id: pick[statuses].id) if draw.rand < 0.4
  end
  project = projects.first
  wiki = project.wiki || Wiki.create!(project: project, start_page: 'Wiki')
  1200.times do |at|
    page = wiki.pages.new(title: "#{pick[what]}_#{pick[things]}_#{at + 1}".tr(' ', '_'))
    page.content = WikiContent.new(page: page, author: ada, text: "First ask #{pick[people].firstname}, then look in box #{draw.rand(10..99)} in #{pick[towns]}.")
    page.save!
  end
end
puts "#{Issue.count} issues, #{Version.count} versions, #{WikiPage.count} pages"
