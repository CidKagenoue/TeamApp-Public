namespace teamapp;

using { cuid, sap.common.CodeList } from '@sap/cds/common';

entity Employees : cuid {
  userId : String(100);
  firstName   : String(100);
  lastName: String(100);
  email  : String(100);
  teamLeadUserId : String(100);
  role: Association to Roles;
  department: Association to Departments;
  location: String(100);
  active: Boolean default true;
}

entity Departments : cuid {
  name: String(100);
}

entity Roles : CodeList {
  key code : String(20) //HR, LEAD, EMPLOYEE, ADMIN  
}